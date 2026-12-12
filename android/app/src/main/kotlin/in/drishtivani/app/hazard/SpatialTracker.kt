package `in`.drishtivani.app.hazard

import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** Port of src/engine/vision/spatialMath.ts. */
object SpatialMath {
    private fun clamp01(v: Double) = min(1.0, max(0.0, v))

    /** Pixel box [x, y, w, h] to frame-relative ratios (TRD §4.1.1). */
    fun normalizeBoundingBox(
        px: Double,
        py: Double,
        pw: Double,
        ph: Double,
        frameWidth: Double,
        frameHeight: Double,
    ): NormalizedBox {
        if (frameWidth <= 0 || frameHeight <= 0) return NormalizedBox(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
        val x = clamp01(px / frameWidth)
        val y = clamp01(py / frameHeight)
        val width = clamp01(min(pw / frameWidth, 1 - x))
        val height = clamp01(min(ph / frameHeight, 1 - y))
        return NormalizedBox(x, y, width, height, x + width / 2, y + height / 2, width * height)
    }

    /**
     * Sector with the 3 % hysteresis deadband. Outer thresholds first, so a big jump resolves
     * to the far side; a new object inside a deadband is CENTER ("in your path").
     */
    fun sectorWithHysteresis(xCenter: Double, previous: Sector?): Sector {
        val delta = HazardConfig.SECTOR_HYSTERESIS_DEADBAND
        val leftBound = HazardConfig.SECTOR_LEFT_BOUNDARY
        val rightBound = HazardConfig.SECTOR_RIGHT_BOUNDARY
        if (xCenter < leftBound - delta) return Sector.LEFT
        if (xCenter > rightBound + delta) return Sector.RIGHT
        if (previous == Sector.LEFT && xCenter < leftBound + delta) return Sector.LEFT
        if (previous == Sector.RIGHT && xCenter > rightBound - delta) return Sector.RIGHT
        return Sector.CENTER
    }

    fun classifyProximity(areaRatio: Double): Proximity = when {
        areaRatio > HazardConfig.PROXIMITY_CLOSE_THRESHOLD -> Proximity.CLOSE
        areaRatio >= HazardConfig.PROXIMITY_MID_THRESHOLD -> Proximity.MID
        else -> Proximity.FAR
    }

    fun centroidDistance(a: NormalizedBox, b: NormalizedBox): Double =
        hypot(a.xCenter - b.xCenter, a.yCenter - b.yCenter)

    /** Intersection-over-union of two normalized boxes. */
    fun boxIoU(a: NormalizedBox, b: NormalizedBox): Double {
        val ix = max(0.0, min(a.x + a.width, b.x + b.width) - max(a.x, b.x))
        val iy = max(0.0, min(a.y + a.height, b.y + b.height) - max(a.y, b.y))
        val inter = ix * iy
        val union = a.width * a.height + b.width * b.height - inter
        return if (union > 0) inter / union else 0.0
    }
}

/** One label observation, weighted by its score. */
data class LabelVote(val label: String, val score: Double)

/**
 * Port of src/engine/vision/spatialBuffer.ts (the tracking part; the memory/recall API lives in
 * the web app only).
 *
 * Association is class-agnostic (ByteTrack-style): each active track's box is predicted forward
 * with a constant-velocity model, and a detection may continue a track if its IoU with the
 * prediction is >= 0.2 or its centroid is within 0.15 of the predicted centroid. Pairs are
 * matched greedily by cost (1 - IoU + normalized distance, plus a small penalty for a label
 * change). The track's label is a score-weighted majority vote over its recent labels, so a
 * car / truck / bus flicker keeps one track ID and one stable label.
 *
 * Not thread-safe: call from the analysis thread only.
 */
class SpatialTracker {
    private class TrackState(
        val record: TrackedRecord,
        val labels: ArrayDeque<LabelVote>,
        /** Constant-velocity model: centroid velocity in normalized units per ms. */
        val vx: Double,
        val vy: Double,
    )

    private val tracks = LinkedHashMap<String, TrackState>()
    private var trackCounter = 0

    val size: Int get() = tracks.size

    /** Integrates one frame of detections; returns this frame's tracked records. */
    fun ingestFrame(
        detections: List<RawDetection>,
        frameWidth: Int,
        frameHeight: Int,
        timestamp: Long,
    ): List<TrackedRecord> {
        evictExpired(timestamp)

        class Candidate(val raw: RawDetection, val bbox: NormalizedBox)
        val candidates = detections
            .filter { it.score >= HazardConfig.MIN_DETECTION_CONFIDENCE }
            .map {
                Candidate(
                    it,
                    SpatialMath.normalizeBoundingBox(
                        it.x, it.y, it.width, it.height, frameWidth.toDouble(), frameHeight.toDouble(),
                    ),
                )
            }

        // Only tracks still in the active horizon are eligible to be continued.
        val activeCutoff = timestamp - HazardConfig.ACTIVE_HORIZON_TTL_MS
        val eligible = tracks.entries
            .filter { it.value.record.timestamp >= activeCutoff && it.value.record.timestamp < timestamp }
            .map { it.key to it.value }

        val maxDistance = HazardConfig.TRACK_MATCH_MAX_DISTANCE
        data class Pair3(val di: Int, val trackId: String, val cost: Double)
        val pairs = mutableListOf<Pair3>()
        candidates.forEachIndexed { di, c ->
            for ((trackId, track) in eligible) {
                val predicted = predictBox(track, timestamp)
                val iou = SpatialMath.boxIoU(c.bbox, predicted)
                val distance = SpatialMath.centroidDistance(c.bbox, predicted)
                if (iou < MIN_MATCH_IOU && distance > maxDistance) continue
                val penalty = if (track.record.label == c.raw.label) 0.0 else LABEL_CHANGE_PENALTY
                pairs += Pair3(di, trackId, 1 - iou + distance / maxDistance + penalty)
            }
        }
        val sorted = pairs.sortedBy { it.cost } // stable, like Array.prototype.sort

        val assigned = HashMap<Int, String>()
        val claimed = HashSet<String>()
        for (p in sorted) {
            if (assigned.containsKey(p.di) || p.trackId in claimed) continue
            assigned[p.di] = p.trackId
            claimed += p.trackId
        }

        return candidates.mapIndexed { di, c ->
            val existing = assigned[di]?.let { tracks[it] }
            val trackId = existing?.record?.trackId ?: nextTrackId(c.raw.label)

            val labels = existing?.labels ?: ArrayDeque()
            labels.addLast(LabelVote(c.raw.label, c.raw.score))
            if (labels.size > LABEL_VOTE_WINDOW) labels.removeFirst()

            var vx = 0.0
            var vy = 0.0
            if (existing != null) {
                val dt = (timestamp - existing.record.timestamp).toDouble()
                if (dt > 0) {
                    val ox = (c.bbox.xCenter - existing.record.bbox.xCenter) / dt
                    val oy = (c.bbox.yCenter - existing.record.bbox.yCenter) / dt
                    vx = VELOCITY_ALPHA * ox + (1 - VELOCITY_ALPHA) * existing.vx
                    vy = VELOCITY_ALPHA * oy + (1 - VELOCITY_ALPHA) * existing.vy
                }
            }

            val record = TrackedRecord(
                trackId = trackId,
                label = majorityLabel(labels, existing?.record?.label),
                confidence = c.raw.score,
                bbox = c.bbox,
                sector = SpatialMath.sectorWithHysteresis(c.bbox.xCenter, existing?.record?.sector),
                proximity = SpatialMath.classifyProximity(c.bbox.areaRatio),
                timestamp = timestamp,
            )
            tracks[trackId] = TrackState(record, labels, vx, vy)
            record
        }
    }

    fun clear() {
        tracks.clear()
    }

    private fun evictExpired(now: Long) {
        val cutoff = now - HazardConfig.DECAY_HORIZON_TTL_MS
        tracks.entries.removeAll { it.value.record.timestamp < cutoff }
    }

    private fun nextTrackId(label: String): String {
        trackCounter += 1
        return "${label.replace(Regex("\\s+"), "_")}-$trackCounter"
    }

    /** Constant-velocity prediction of a track's box at [timestamp] (size held constant). */
    private fun predictBox(track: TrackState, timestamp: Long): NormalizedBox {
        val box = track.record.bbox
        val dt = min(max(0L, timestamp - track.record.timestamp), MAX_PREDICTION_MS).toDouble()
        val dx = track.vx * dt
        val dy = track.vy * dt
        return box.copy(x = box.x + dx, y = box.y + dy, xCenter = box.xCenter + dx, yCenter = box.yCenter + dy)
    }

    companion object {
        /** Majority vote over this many recent labels. */
        const val LABEL_VOTE_WINDOW = 10

        /** A detection whose IoU with the predicted box reaches this is a match candidate. */
        const val MIN_MATCH_IOU = 0.2

        /** Velocity EMA weight for the newest observation. */
        const val VELOCITY_ALPHA = 0.5

        /** Never extrapolate the motion model further than this (occlusion). */
        const val MAX_PREDICTION_MS = 1000L

        /** Small cost penalty for a label change, so same-class pairs win ties. */
        const val LABEL_CHANGE_PENALTY = 0.1

        /**
         * Score-weighted majority label. Ties keep the incumbent (the track's current label)
         * for stability, otherwise the most recent label wins.
         */
        fun majorityLabel(votes: Collection<LabelVote>, incumbent: String?): String {
            val totals = LinkedHashMap<String, Double>()
            for (v in votes) totals[v.label] = (totals[v.label] ?: 0.0) + v.score
            var best = if (incumbent != null && totals.containsKey(incumbent)) incumbent else votes.lastOrNull()?.label ?: ""
            var bestScore = totals[best] ?: 0.0
            for ((label, score) in totals) {
                if (score > bestScore + 1e-9) {
                    best = label
                    bestScore = score
                }
            }
            return best
        }
    }
}
