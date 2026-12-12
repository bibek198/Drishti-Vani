package `in`.drishtivani.app.perception

import `in`.drishtivani.app.hazard.RawDetection
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * Pure post-processing for the raw YOLO head exported by training/export.py (nms=False):
 * output [1, 4 + nc, N] (or [1, N, 4 + nc]) with cx, cy, w, h then per-class scores.
 * Mirrors src/engine/vision/yoloDetector.ts: letterbox math, box-format auto-detection,
 * score filter, pre-NMS top-K, class-wise NMS, un-letterbox to source pixels.
 */
object YoloDecoder {
    const val IOU_THRESHOLD = 0.45
    const val MAX_BOXES = 20
    const val MIN_SCORE = 0.25
    const val PRE_NMS_TOP_K = 1000
    const val PAD_VALUE = 114

    data class Letterbox(
        val inputSize: Int,
        val scale: Double,
        val newWidth: Int,
        val newHeight: Int,
        val padX: Int,
        val padY: Int,
    )

    data class OutputLayout(val anchorsFirst: Boolean, val numAnchors: Int)

    fun computeLetterbox(srcWidth: Int, srcHeight: Int, inputSize: Int): Letterbox {
        require(srcWidth > 0 && srcHeight > 0) { "frame size must be positive" }
        val scale = min(inputSize.toDouble() / srcWidth, inputSize.toDouble() / srcHeight)
        val newWidth = min(inputSize, Math.round(srcWidth * scale).toInt())
        val newHeight = min(inputSize, Math.round(srcHeight * scale).toInt())
        return Letterbox(
            inputSize, scale, newWidth, newHeight,
            floor((inputSize - newWidth) / 2.0).toInt(),
            floor((inputSize - newHeight) / 2.0).toInt(),
        )
    }

    fun resolveOutputLayout(shape: IntArray, numClasses: Int): OutputLayout {
        val channels = 4 + numClasses
        val dims = if (shape.size == 3 && shape[0] == 1) shape.copyOfRange(1, 3) else shape
        require(dims.size == 2) { "unexpected YOLO output shape ${shape.contentToString()}" }
        val (a, b) = dims[0] to dims[1]
        return when {
            a == channels -> OutputLayout(false, b)
            b == channels -> OutputLayout(true, a)
            else -> throw IllegalArgumentException(
                "YOLO output ${shape.contentToString()} does not match $numClasses classes (expected a dimension " +
                    "of $channels); is labels.txt from the same export?",
            )
        }
    }

    /**
     * Decodes [output] (already dequantized) into detections in source-frame pixels.
     * @param srcWidth upright frame width the letterbox was computed from.
     */
    fun decode(
        output: FloatArray,
        layout: OutputLayout,
        labels: List<String>,
        lb: Letterbox,
        srcWidth: Int,
        srcHeight: Int,
        minScore: Double = MIN_SCORE,
        iouThreshold: Double = IOU_THRESHOLD,
        maxBoxes: Int = MAX_BOXES,
    ): List<RawDetection> {
        val nc = labels.size
        val n = layout.numAnchors
        val channels = 4 + nc
        fun at(c: Int, a: Int): Float = if (layout.anchorsFirst) output[a * channels + c] else output[c * n + a]

        // Pixels vs normalised: anchor centres span the whole input in pixel models.
        var maxCoord = 0f
        for (a in 0 until n) for (c in 0 until 4) maxCoord = max(maxCoord, at(c, a))
        val k = if (maxCoord > 2f) 1.0 else lb.inputSize.toDouble()

        class Cand(val x1: Double, val y1: Double, val x2: Double, val y2: Double, val score: Double, val cls: Int)
        val cands = ArrayList<Cand>()
        for (a in 0 until n) {
            var best = -1
            var bestScore = 0f
            for (c in 0 until nc) {
                val s = at(4 + c, a)
                if (s > bestScore) {
                    bestScore = s
                    best = c
                }
            }
            if (best < 0 || bestScore < minScore) continue
            val cx = at(0, a) * k
            val cy = at(1, a) * k
            val w = at(2, a) * k
            val h = at(3, a) * k
            cands += Cand(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, bestScore.toDouble(), best)
        }
        val top = cands.sortedByDescending { it.score }.take(PRE_NMS_TOP_K)

        // Class-wise greedy NMS.
        val kept = ArrayList<Cand>()
        for ((_, group) in top.groupBy { it.cls }) {
            val survivors = ArrayList<Cand>()
            for (c in group) { // already score-descending
                if (survivors.none { iou(it.x1, it.y1, it.x2, it.y2, c.x1, c.y1, c.x2, c.y2) > iouThreshold }) survivors += c
            }
            kept += survivors
        }

        return kept.sortedByDescending { it.score }.take(maxBoxes).mapNotNull { c ->
            val box = letterboxToSource(c.x1, c.y1, c.x2, c.y2, lb, srcWidth, srcHeight)
            if (box[2] <= 0 || box[3] <= 0) null else RawDetection(labels[c.cls], c.score, box[0], box[1], box[2], box[3])
        }
    }

    /** Model-input corner box to source-frame [x, y, w, h], clipped to the frame. */
    fun letterboxToSource(x1: Double, y1: Double, x2: Double, y2: Double, lb: Letterbox, srcWidth: Int, srcHeight: Int): DoubleArray {
        fun clamp(v: Double, maxV: Int) = min(maxV.toDouble(), max(0.0, v))
        val sx1 = clamp((x1 - lb.padX) / lb.scale, srcWidth)
        val sy1 = clamp((y1 - lb.padY) / lb.scale, srcHeight)
        val sx2 = clamp((x2 - lb.padX) / lb.scale, srcWidth)
        val sy2 = clamp((y2 - lb.padY) / lb.scale, srcHeight)
        return doubleArrayOf(sx1, sy1, sx2 - sx1, sy2 - sy1)
    }

    fun iou(ax1: Double, ay1: Double, ax2: Double, ay2: Double, bx1: Double, by1: Double, bx2: Double, by2: Double): Double {
        val iw = max(0.0, min(ax2, bx2) - max(ax1, bx1))
        val ih = max(0.0, min(ay2, by2) - max(ay1, by1))
        val inter = iw * ih
        val union = (ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - inter
        return if (union > 0) inter / union else 0.0
    }

    /** Parses labels.txt: one class name per line, in ID order; blank lines are skipped. */
    fun parseLabels(text: String): List<String> = text.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
}
