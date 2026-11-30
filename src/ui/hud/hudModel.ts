import { DRISHTI_CONFIG, isThreatClass } from '../../config/constants';
import type { DetectedObjectRecord, EvaluatorHUDState, HUDRenderedBox } from '../../contracts';

export interface HudInputs {
  canvasWidth: number;
  canvasHeight: number;
  active: readonly DetectedObjectRecord[];
  isCurtainActive: boolean;
  isEmergencyAlertActive: boolean;
  /** Track that triggered the current alert, if it came from real detections. */
  hazardTrackId: string | null;
}

/**
 * A box is drawn as a threat if it is the track that fired the alert or, during an
 * emergency, any whitelisted vehicle in the CENTER corridor (TRD §8 rule, refined).
 */
export function isThreatRecord(
  record: DetectedObjectRecord,
  isEmergency: boolean,
  hazardTrackId: string | null,
): boolean {
  if (hazardTrackId !== null && record.trackId === hazardTrackId) return true;
  return isEmergency && record.spatial.sector === 'CENTER' && isThreatClass(record.label);
}

export function boxColor(record: DetectedObjectRecord, isThreat: boolean): string {
  if (isThreat) return DRISHTI_CONFIG.DISPLAY.COLOR_ALERT;
  return record.spatial.proximity === 'CLOSE'
    ? DRISHTI_CONFIG.DISPLAY.COLOR_PROXIMITY
    : DRISHTI_CONFIG.DISPLAY.COLOR_ACCENT;
}

/** Pure projection of tracked records into canvas pixel space (schema §6.1). */
export function computeHudState(inputs: HudInputs): EvaluatorHUDState {
  const { canvasWidth: w, canvasHeight: h } = inputs;
  const renderedBoxes: HUDRenderedBox[] = inputs.isCurtainActive
    ? []
    : inputs.active.map((record) => {
        const isThreat = isThreatRecord(
          record,
          inputs.isEmergencyAlertActive,
          inputs.hazardTrackId,
        );
        return {
          trackId: record.trackId,
          label: record.label,
          sector: record.spatial.sector,
          proximity: record.spatial.proximity,
          boxPixels: [
            record.bbox.x * w,
            record.bbox.y * h,
            record.bbox.width * w,
            record.bbox.height * h,
          ],
          isThreat,
          color: boxColor(record, isThreat),
        };
      });
  return {
    canvasWidth: w,
    canvasHeight: h,
    sectorDividers: {
      leftX: w * DRISHTI_CONFIG.VISION.SECTOR_LEFT_BOUNDARY,
      rightX: w * DRISHTI_CONFIG.VISION.SECTOR_RIGHT_BOUNDARY,
    },
    renderedBoxes,
    isCurtainActive: inputs.isCurtainActive,
    isEmergencyAlertActive: inputs.isEmergencyAlertActive,
  };
}

export function formatTag(box: Pick<HUDRenderedBox, 'label' | 'sector' | 'proximity'>): string {
  return `${box.label} [${box.sector} | ${box.proximity}]`;
}
