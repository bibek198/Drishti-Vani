import { DRISHTI_CONFIG } from '../../config/constants';
import type { DetectedObjectRecord, EvaluatorHUDState } from '../../contracts';
import { formatTag } from './hudModel';

export interface HudTelemetry {
  fps: number;
  frameMs: number;
  tensors: number | null;
  backend: string | null;
}

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

/**
 * Draws the evaluator overlay on a transparent canvas above the live video (TRD §8):
 * dashed 35% / 65% dividers, sector badges, bounding boxes with label pills, faded
 * decay-horizon ghosts, and a telemetry strip. `scale` = device pixel ratio × a size factor,
 * so text and strokes stay legible and proportionate from phone to presentation screen.
 */
export function renderHud(
  ctx: CanvasRenderingContext2D,
  hud: EvaluatorHUDState,
  decay: readonly DetectedObjectRecord[],
  now: number,
  telemetry: HudTelemetry,
  scale: number,
): void {
  const { canvasWidth: w, canvasHeight: h } = hud;
  ctx.clearRect(0, 0, w, h);
  if (hud.isCurtainActive) return; // The DOM curtain overlay covers the viewport.

  const px = (n: number): number => n * scale;

  // 1. Sector dividers.
  ctx.save();
  ctx.setLineDash([px(8), px(6)]);
  ctx.strokeStyle = hud.isEmergencyAlertActive
    ? DRISHTI_CONFIG.DISPLAY.COLOR_ALERT
    : DRISHTI_CONFIG.DISPLAY.COLOR_SECTOR_LINE;
  ctx.lineWidth = px(2.5);
  for (const x of [hud.sectorDividers.leftX, hud.sectorDividers.rightX]) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  ctx.restore();

  // 2. Sector header badges on a dark backing for contrast over bright scenes.
  ctx.font = `bold ${px(12)}px ${MONO}`;
  ctx.textBaseline = 'middle';
  const badges: Array<[string, string, number, number]> = [
    ['LEFT (0-35%)', 'LEFT', px(8), hud.sectorDividers.leftX],
    [
      'CENTER (35-65%)',
      'CENTER',
      hud.sectorDividers.leftX + px(8),
      hud.sectorDividers.rightX - hud.sectorDividers.leftX,
    ],
    ['RIGHT (65-100%)', 'RIGHT', hud.sectorDividers.rightX + px(8), w - hud.sectorDividers.rightX],
  ];
  for (const [full, short, x, sectorWidth] of badges) {
    // Fall back to the short label when the sector is too narrow for the full one.
    const text = ctx.measureText(full).width + px(16) <= sectorWidth ? full : short;
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(11, 15, 25, 0.75)';
    ctx.fillRect(x - px(4), px(6), tw + px(8), px(20));
    ctx.fillStyle = DRISHTI_CONFIG.DISPLAY.COLOR_ACCENT;
    ctx.fillText(text, x, px(16));
  }

  // 3. Decay-horizon ghosts (temporal memory, 3–8 s).
  ctx.save();
  ctx.setLineDash([px(4), px(4)]);
  ctx.lineWidth = px(1.5);
  ctx.font = `bold ${px(10)}px ${MONO}`;
  for (const r of decay) {
    const x = r.bbox.x * w;
    const y = r.bbox.y * h;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
    ctx.strokeRect(x, y, r.bbox.width * w, r.bbox.height * h);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.95)';
    const ago = Math.max(1, Math.round((now - r.timestamp) / 1000));
    ctx.fillText(`${r.label} (${ago}s ago)`, x + px(4), y + px(10));
  }
  ctx.restore();

  // 4. Live bounding boxes with label pills.
  ctx.font = `bold ${px(11)}px ${MONO}`;
  for (const box of hud.renderedBoxes) {
    const [bx, by, bw, bh] = box.boxPixels;
    ctx.strokeStyle = box.color;
    ctx.lineWidth = px(box.isThreat ? 4 : 2);
    ctx.strokeRect(bx, by, bw, bh);

    const tag = box.isThreat ? `⚠ ${formatTag(box)}` : formatTag(box);
    const tagW = ctx.measureText(tag).width + px(12);
    const tagH = px(22);
    // Keep the pill on-canvas: above the box when there is room, otherwise inside it.
    // Never under the sector badge row (ends at 26 px).
    const badgeRowBottom = px(30);
    const tagY = by - tagH >= badgeRowBottom ? by - tagH : Math.max(by, badgeRowBottom);
    const tagX = Math.min(Math.max(0, bx), Math.max(0, w - tagW));
    ctx.fillStyle = 'rgba(11, 15, 25, 0.88)';
    ctx.fillRect(tagX, tagY, tagW, tagH);
    ctx.fillStyle = box.isThreat
      ? DRISHTI_CONFIG.DISPLAY.COLOR_ALERT
      : DRISHTI_CONFIG.DISPLAY.COLOR_TEXT;
    ctx.fillText(tag, tagX + px(6), tagY + tagH / 2);
  }

  // 5. Telemetry strip (backend dropped on narrow canvases).
  const narrow = w < px(420);
  const parts = [
    `${telemetry.fps.toFixed(1)} FPS`,
    `${Math.round(telemetry.frameMs)} ms/frame`,
    telemetry.tensors !== null ? `${telemetry.tensors} tensors` : null,
    telemetry.backend && !narrow ? telemetry.backend.toUpperCase() : null,
  ].filter((p): p is string => p !== null);
  const strip = parts.join(' • ');
  ctx.font = `600 ${px(11)}px ${MONO}`;
  const sw = ctx.measureText(strip).width;
  ctx.fillStyle = 'rgba(11, 15, 25, 0.75)';
  ctx.fillRect(px(6), h - px(26), sw + px(12), px(20));
  ctx.fillStyle = DRISHTI_CONFIG.DISPLAY.COLOR_MUTED;
  ctx.fillText(strip, px(12), h - px(16));
}
