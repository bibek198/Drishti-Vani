import { DRISHTI_CONFIG } from '../../config/constants';
import type { DetectedObjectRecord, EvaluatorHUDState } from '../../contracts';

export interface HudTelemetry {
  fps: number;
  frameMs: number;
  tensors: number | null;
  backend: string | null;
}

/** System UI stack (SF Pro on Apple platforms) for labels; mono only for telemetry numbers. */
const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif';

/** Shared "dark glass" look for every floating chip drawn on the canvas. */
const CHIP_FILL = 'rgba(11, 15, 25, 0.72)';
const CHIP_FILL_STRONG = 'rgba(11, 15, 25, 0.86)';
const CHIP_STROKE = 'rgba(255, 255, 255, 0.14)';
const GHOST_STROKE = 'rgba(148, 163, 184, 0.55)';
const GHOST_TEXT = 'rgba(180, 192, 208, 0.9)';

type Ctx = CanvasRenderingContext2D;

/** Rounded-rectangle path with a manual fallback for engines without `ctx.roundRect`. */
function roundedRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Fill + 1px hairline stroke, the canvas equivalent of `.dv-float`. */
function drawChip(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  scale: number,
  fill: string = CHIP_FILL,
): void {
  roundedRectPath(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = Math.max(1, scale);
  ctx.strokeStyle = CHIP_STROKE;
  ctx.stroke();
}

/** Short L-shaped accents on each corner of a box, following its rounded corners. */
function drawCornerBrackets(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  arm: number,
): void {
  const a = Math.min(arm, w / 2, h / 2);
  const r = Math.min(radius, a);
  ctx.beginPath();
  // top-left
  ctx.moveTo(x, y + a);
  ctx.arcTo(x, y, x + a, y, r);
  ctx.lineTo(x + a, y);
  // top-right
  ctx.moveTo(x + w - a, y);
  ctx.arcTo(x + w, y, x + w, y + a, r);
  ctx.lineTo(x + w, y + a);
  // bottom-right
  ctx.moveTo(x + w, y + h - a);
  ctx.arcTo(x + w, y + h, x + w - a, y + h, r);
  ctx.lineTo(x + w - a, y + h);
  // bottom-left
  ctx.moveTo(x + a, y + h);
  ctx.arcTo(x, y + h, x, y + h - a, r);
  ctx.lineTo(x, y + h - a);
  ctx.stroke();
}

/**
 * Draws the evaluator overlay on a transparent canvas above the live video (TRD §8):
 * dashed 35% / 65% dividers, sector badges, rounded bounding boxes with label pills, faded
 * decay-horizon ghosts, and a telemetry pill. `scale` = device pixel ratio × a size factor,
 * so text and strokes stay legible and proportionate from phone to presentation screen.
 */
export function renderHud(
  ctx: Ctx,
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
  const { leftX, rightX } = hud.sectorDividers;

  // 1. Sector dividers — dashed (~57% on), butt caps so the duty cycle stays honest.
  ctx.save();
  ctx.setLineDash([px(8), px(6)]);
  ctx.lineCap = 'butt';
  ctx.strokeStyle = hud.isEmergencyAlertActive
    ? DRISHTI_CONFIG.DISPLAY.COLOR_ALERT
    : DRISHTI_CONFIG.DISPLAY.COLOR_SECTOR_LINE;
  ctx.lineWidth = px(2.5);
  for (const x of [leftX, rightX]) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  ctx.restore();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  // 2. Sector header pills (short label when the sector is too narrow for the full one).
  const badgeTop = px(10);
  const badgeH = px(24);
  const badgePadX = px(10);
  ctx.font = `600 ${px(11.5)}px ${SANS}`;
  const badges: Array<[string, string, number, number]> = [
    ['LEFT · 0–35%', 'LEFT', 0, leftX],
    ['CENTER · 35–65%', 'CENTER', leftX, rightX - leftX],
    ['RIGHT · 65–100%', 'RIGHT', rightX, w - rightX],
  ];
  for (const [full, short, sectorX, sectorWidth] of badges) {
    const inset = px(10);
    const text =
      ctx.measureText(full).width + badgePadX * 2 + inset * 2 <= sectorWidth ? full : short;
    const tw = ctx.measureText(text).width;
    const bx = sectorX + inset;
    drawChip(ctx, bx, badgeTop, tw + badgePadX * 2, badgeH, scale);
    ctx.fillStyle = DRISHTI_CONFIG.DISPLAY.COLOR_ACCENT;
    ctx.fillText(text, bx + badgePadX, badgeTop + badgeH / 2);
  }
  const badgeRowBottom = badgeTop + badgeH + px(6);

  // 3. Decay-horizon ghosts (temporal memory, 3–8 s): soft dashed outline + "(Ns ago)".
  ctx.save();
  ctx.setLineDash([px(5), px(5)]);
  ctx.lineWidth = px(1.25);
  ctx.font = `500 ${px(10.5)}px ${SANS}`;
  for (const r of decay) {
    const x = r.bbox.x * w;
    const y = r.bbox.y * h;
    ctx.strokeStyle = GHOST_STROKE;
    roundedRectPath(ctx, x, y, r.bbox.width * w, r.bbox.height * h, px(8));
    ctx.stroke();
    ctx.fillStyle = GHOST_TEXT;
    const ago = Math.max(1, Math.round((now - r.timestamp) / 1000));
    ctx.fillText(`${r.label} (${ago}s ago)`, x + px(8), y + px(12));
  }
  ctx.restore();

  // 4. Live bounding boxes with attached label pills.
  const tagH = px(24);
  const dotR = px(3.5);
  for (const box of hud.renderedBoxes) {
    const [bx, by, bw, bh] = box.boxPixels;
    const radius = px(8);

    // Faint tinted wash + rounded outline, then brighter corner brackets as accents.
    ctx.save();
    roundedRectPath(ctx, bx, by, bw, bh, radius);
    ctx.globalAlpha = box.isThreat ? 0.12 : 0.06;
    ctx.fillStyle = box.color;
    ctx.fill();
    ctx.globalAlpha = box.isThreat ? 1 : 0.7;
    ctx.strokeStyle = box.color;
    ctx.lineWidth = px(box.isThreat ? 4 : 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    ctx.lineWidth = px(box.isThreat ? 5 : 3.5);
    drawCornerBrackets(ctx, bx, by, bw, bh, radius, px(16));
    ctx.restore();

    const tag = `${box.isThreat ? '⚠ ' : ''}${box.label} · ${box.sector} · ${box.proximity}`;
    ctx.font = `600 ${px(12)}px ${SANS}`;
    const textW = ctx.measureText(tag).width;
    const padL = px(9);
    const gap = px(7);
    const padR = px(11);
    const tagW = padL + dotR * 2 + gap + textW + padR;
    // Keep the pill on-canvas: above the box when there is room, otherwise inside it.
    // Never under the sector badge row.
    const above = by - tagH - px(4);
    const tagY = above >= badgeRowBottom ? above : Math.max(by + px(4), badgeRowBottom);
    const tagX = Math.min(Math.max(0, bx), Math.max(0, w - tagW));
    drawChip(ctx, tagX, tagY, tagW, tagH, scale, CHIP_FILL_STRONG);
    ctx.beginPath();
    ctx.arc(tagX + padL + dotR, tagY + tagH / 2, dotR, 0, Math.PI * 2);
    ctx.fillStyle = box.color;
    ctx.fill();
    ctx.fillStyle = box.isThreat
      ? DRISHTI_CONFIG.DISPLAY.COLOR_ALERT
      : DRISHTI_CONFIG.DISPLAY.COLOR_TEXT;
    ctx.fillText(tag, tagX + padL + dotR * 2 + gap, tagY + tagH / 2);
  }

  // 5. Telemetry pill, bottom-left (backend dropped on narrow canvases).
  const narrow = w < px(420);
  const parts = [
    `${telemetry.fps.toFixed(1)} FPS`,
    `${Math.round(telemetry.frameMs)} ms`,
    telemetry.tensors !== null ? `${telemetry.tensors} tensors` : null,
    telemetry.backend && !narrow ? telemetry.backend.toUpperCase() : null,
  ].filter((p): p is string => p !== null);
  const strip = parts.join('  ·  ');
  ctx.font = `600 ${px(11)}px ${SANS}`;
  const sw = ctx.measureText(strip).width;
  const stripH = px(24);
  const stripPad = px(11);
  const stripX = px(10);
  const stripY = h - stripH - px(10);
  drawChip(ctx, stripX, stripY, sw + stripPad * 2, stripH, scale);
  ctx.fillStyle = DRISHTI_CONFIG.DISPLAY.COLOR_MUTED;
  ctx.fillText(strip, stripX + stripPad, stripY + stripH / 2);
}
