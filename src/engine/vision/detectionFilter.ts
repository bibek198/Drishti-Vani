import type { RawDetection } from './spatialBuffer';

/**
 * Drops detections that are almost always wrong for a blind pedestrian's camera, before they
 * reach tracking, memory or the hazard engine.
 *
 *  1. Navigation-irrelevant COCO classes (food, toys, sports gear…) need high confidence.
 *     COCO-SSD readily calls T-shirt prints, posters and patterned cloth "hot dog", "pizza",
 *     "kite" or "teddy bear" at 0.4–0.55.
 *  2. Anything except a carried item that sits mostly inside a person's box is treated as a
 *     print on their clothes unless its score is high.
 *  3. Boxes covering almost the whole frame (except people, vehicles and furniture seen up
 *     close) are usually the model naming the background.
 */

/** Classes a pedestrian rarely needs and COCO-SSD often hallucinates. */
const LOW_VALUE_CLASSES = new Set([
  'hot dog',
  'pizza',
  'donut',
  'cake',
  'sandwich',
  'broccoli',
  'carrot',
  'banana',
  'apple',
  'orange',
  'teddy bear',
  'kite',
  'frisbee',
  'skis',
  'snowboard',
  'surfboard',
  'skateboard',
  'sports ball',
  'baseball bat',
  'baseball glove',
  'tennis racket',
  'hair drier',
  'toothbrush',
  'scissors',
  'tie',
  'giraffe',
  'zebra',
  'elephant',
  'bear',
  'sheep',
  'airplane',
  'boat',
  'train',
  'fire hydrant',
  'parking meter',
  'clock',
  'vase',
]);

/** Things a person really does hold or wear that should survive inside their box. */
const CARRIED_CLASSES = new Set([
  'cell phone',
  'bottle',
  'cup',
  'handbag',
  'backpack',
  'umbrella',
  'book',
  'remote',
  'laptop',
  'keyboard',
  'mouse',
  'wallet',
  'currency_note',
  'medicine_strip',
  'spectacles',
]);

/** Large things that legitimately fill the frame when close. */
const MAY_FILL_FRAME = new Set([
  'person',
  'car',
  'bus',
  'truck',
  'auto_rickshaw',
  'e_rickshaw',
  'motorcycle',
  'motorcycle_scooter',
  'cow',
  'cow_buffalo',
  'dog',
  'bed',
  'couch',
  'dining table',
  'door',
  'wall',
  'tv',
  'refrigerator',
]);

export const FILTER = {
  LOW_VALUE_MIN_SCORE: 0.7,
  INSIDE_PERSON_MIN_SCORE: 0.75,
  INSIDE_PERSON_FRACTION: 0.7,
  FRAME_FILL_FRACTION: 0.85,
  FRAME_FILL_MIN_SCORE: 0.75,
} as const;

function area([, , w, h]: RawDetection['bbox']): number {
  return Math.max(0, w) * Math.max(0, h);
}

/** Fraction of `inner` covered by `outer`. */
function coveredFraction(inner: RawDetection['bbox'], outer: RawDetection['bbox']): number {
  const a = area(inner);
  if (a === 0) return 0;
  const x0 = Math.max(inner[0], outer[0]);
  const y0 = Math.max(inner[1], outer[1]);
  const x1 = Math.min(inner[0] + inner[2], outer[0] + outer[2]);
  const y1 = Math.min(inner[1] + inner[3], outer[1] + outer[3]);
  return (Math.max(0, x1 - x0) * Math.max(0, y1 - y0)) / a;
}

export function filterImplausibleDetections(
  detections: readonly RawDetection[],
  frameWidth: number,
  frameHeight: number,
): RawDetection[] {
  const frameArea = Math.max(1, frameWidth * frameHeight);
  const people = detections.filter((d) => d.class === 'person');
  return detections.filter((d) => {
    const label = d.class;
    if (LOW_VALUE_CLASSES.has(label) && d.score < FILTER.LOW_VALUE_MIN_SCORE) return false;
    if (
      label !== 'person' &&
      !CARRIED_CLASSES.has(label) &&
      !MAY_FILL_FRAME.has(label) &&
      d.score < FILTER.INSIDE_PERSON_MIN_SCORE &&
      people.some((p) => coveredFraction(d.bbox, p.bbox) >= FILTER.INSIDE_PERSON_FRACTION)
    ) {
      return false;
    }
    if (
      !MAY_FILL_FRAME.has(label) &&
      area(d.bbox) / frameArea >= FILTER.FRAME_FILL_FRACTION &&
      d.score < FILTER.FRAME_FILL_MIN_SCORE
    ) {
      return false;
    }
    return true;
  });
}
