import { DRISHTI_CONFIG } from '../../config/constants';
import type { DetectedObjectRecord, ProximityTier } from '../../contracts';
import { xCenterToBearing, type RelativeDirection } from '../sensors/heading';
import { distanceToSteps, estimateBoxDistanceM } from '../vision/cameraModel';

/** One tracked object, anchored to the world by compass bearing. */
export interface WorldObservation {
  trackId: string;
  label: string;
  /** Peak confidence seen on this track (the speaking floor is checked against it). */
  confidence: number;
  /** World bearing, degrees clockwise from north (or from the session's reference heading). */
  bearingDeg: number;
  /** Rough distance in steps (1 step ≈ 0.7 m); null when unknown. */
  distanceSteps: number | null;
  proximity: ProximityTier;
  xCenter: number;
  yCenter: number;
  /** Bottom edge of the box (y + height), normalized. */
  bottom: number;
  areaRatio: number;
  /** Epoch ms of the latest sighting. */
  timestamp: number;
}

/** What a reply was about, so follow-ups ("aur uske left mein?") can refer back to it. */
export interface ConversationSubject {
  label: string;
  bearingDeg: number | null;
  distanceSteps: number | null;
}

export type FollowUpDirection = RelativeDirection | 'near';

/** Cloud scene-graph entry (shape fixed by the Gemini context contract). */
export interface CloudSceneItem {
  label: string;
  direction: RelativeDirection;
  distanceSteps: number | null;
  lastSeenMsAgo: number;
}

export function proximityToSteps(proximity: ProximityTier): number {
  const m = DRISHTI_CONFIG.MEMORY;
  return proximity === 'CLOSE' ? m.STEPS_CLOSE : proximity === 'MID' ? m.STEPS_MID : m.STEPS_FAR;
}

export function isSpeakable(confidence: number): boolean {
  return confidence >= DRISHTI_CONFIG.MEMORY.SPEAK_MIN_CONFIDENCE;
}

/** Projects a camera-relative detection into the world frame for the given heading. */
export function toWorldObservation(
  record: DetectedObjectRecord,
  heading: number,
  previous?: WorldObservation,
): WorldObservation {
  const { bbox } = record;
  return {
    trackId: record.trackId,
    label: record.label,
    confidence: Math.max(previous?.confidence ?? 0, record.confidence),
    bearingDeg: xCenterToBearing(bbox.xCenter, heading),
    distanceSteps:
      distanceToSteps(estimateBoxDistanceM(record.label, bbox)) ??
      proximityToSteps(record.spatial.proximity),
    proximity: record.spatial.proximity,
    xCenter: bbox.xCenter,
    yCenter: bbox.yCenter,
    bottom: bbox.y + bbox.height,
    areaRatio: bbox.areaRatio,
    timestamp: record.timestamp,
  };
}
