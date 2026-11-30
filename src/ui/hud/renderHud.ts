import { DRISHTI_CONFIG } from '../../config/constants';
import type {
  DetectedObjectRecord,
  EvaluatorHUDState,
  ProximityTier,
  SpatialSector,
} from '../../contracts';

export interface HudTelemetry {
  fps: number;
  frameMs: number;
  tensors: number | null;
  backend: string | null;
}

/** System UI stack (SF Pro on Apple platforms). */
const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif';

/**
 * Canvas colours are fixed (not theme tokens): the HUD sits on the camera image, so it keeps
 * one dark-glass look in every theme.
 */
const CHIP_FILL = 'rgba(11, 15, 25, 0.78)';
const CHIP_FILL_STRONG = 'rgba(11, 15, 25, 0.88)';
const CHIP_STROKE = 'rgba(255, 255, 255, 0.16)';
const ACCENT = DRISHTI_CONFIG.DISPLAY.COLOR_ACCENT; // #FACC15
const ON_ACCENT = DRISHTI_CONFIG.DISPLAY.COLOR_BG; // #0B0F19, 12.5:1 on accent
const GHOST_STROKE = 'rgba(148, 163, 184, 0.6)';
const GHOST_TEXT = '#C5CEDC';

/** Minimum on-screen (CSS px) type size for every HUD label. */
const LABEL_PX = 14;

const SECTOR_NAME: Readonly<Record<SpatialSector, string>> = {
  LEFT: 'Left',
  CENTER: 'Centre',
  RIGHT: 'Right',
};

const PROXIMITY_NAME: Readonly<Record<ProximityTier, string>> = {
  CLOSE: 'Close',
  MID: 'Mid',
  FAR: 'Far',
};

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

/** Pill fill + hairline stroke. */
function drawChip(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  scale: number,
  fill: string = CHIP_FILL,
  stroke: string = CHIP_STROKE,
): void {
  roundedRectPath(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = Math.max(1, scale);
  ctx.strokeStyle = stroke;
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
  ctx.moveTo(x, y + a);
  ctx.arcTo(x, y, x + a, y, r);
  ctx.lineTo(x + a, y);
  ctx.moveTo(x + w - a, y);
  ctx.arcTo(x + w, y, x + w, y + a, r);
  ctx.lineTo(x + w, y + a);
  ctx.moveTo(x + w, y + h - a);
  ctx.arcTo(x + w, y + h, x + w - a, y + h, r);
  ctx.lineTo(x + w - a, y + h);
  ctx.moveTo(x + a, y + h);
  ctx.arcTo(x, y + h, x, y + h - a, r);
  ctx.lineTo(x, y + h - a);
  ctx.stroke();
}

/**
 * Draws the evaluator overlay on a transparent canvas above the live video (TRD §8):
 * dashed 35% / 65% dividers, zone badges (accent-filled when occupied), rounded bounding boxes
 * with label pills, faded decay-horizon ghosts, and a telemetry pill.
 *
 * `scale` = device pixel ratio × a size factor (≥ 1), so one `px(n)` unit is at least one CSS
 * pixel and labels never render below 14 CSS px.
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

  // 1. Zone dividers — dashed (8 on / 6 off ≈ 57%), butt caps so the duty cycle stays honest.
  //    AC7: yellow, ≥ 2×scale wide, vertical coverage 30–95% of the pixel column.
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

  // 2. Zone badges, inset inside their own zone so they never sit on a divider column.
  const occupied: Record<SpatialSector, boolean> = { LEFT: false, CENTER: false, RIGHT: false };
  for (const box of hud.renderedBoxes) occupied[box.sector] = true;

  const badgeTop = px(10);
  const badgeH = px(28);
  const badgePadX = px(11);
  const inset = px(10);
  ctx.font = `600 ${px(LABEL_PX + 0.5)}px ${SANS}`;
  const zones: Array<[SpatialSector, string, number, number]> = [
    ['LEFT', '0–35%', 0, leftX],
    ['CENTER', '35–65%', leftX, rightX - leftX],
    ['RIGHT', '65–100%', rightX, w - rightX],
  ];
  for (const [sector, range, zoneX, zoneW] of zones) {
    const short = SECTOR_NAME[sector];
    const full = `${short} · ${range}`;
    const fits = (t: string): boolean =>
      ctx.measureText(t).width + badgePadX * 2 + inset * 2 <= zoneW;
    const text = fits(full) ? full : short;
    const tw = ctx.measureText(text).width;
    const bx = zoneX + inset;
    const active = occupied[sector];
    drawChip(
      ctx,
      bx,
      badgeTop,
      tw + badgePadX * 2,
      badgeH,
      scale,
      active ? ACCENT : CHIP_FILL,
      active ? 'rgba(11, 15, 25, 0.35)' : CHIP_STROKE,
    );
    ctx.fillStyle = active ? ON_ACCENT : '#FFFFFF';
    ctx.fillText(text, bx + badgePadX, badgeTop + badgeH / 2);
  }
  const badgeRowBottom = badgeTop + badgeH + px(6);

  // 3. Decay-horizon ghosts (temporal memory, 3–8 s): dashed muted outline + "(Ns ago)" pill.
  ctx.save();
  ctx.font = `500 ${px(LABEL_PX)}px ${SANS}`;
  for (const r of decay) {
    const x = r.bbox.x * w;
    const y = r.bbox.y * h;
    ctx.setLineDash([px(5), px(5)]);
    ctx.lineWidth = px(1.5);
    ctx.strokeStyle = GHOST_STROKE;
    roundedRectPath(ctx, x, y, r.bbox.width * w, r.bbox.height * h, px(10));
    ctx.stroke();
    ctx.setLineDash([]);
    const ago = Math.max(1, Math.round((now - r.timestamp) / 1000));
    const text = `${r.label} (${ago}s ago)`;
    const tw = ctx.measureText(text).width;
    const gh = px(24);
    const gx = Math.min(Math.max(0, x + px(6)), Math.max(0, w - tw - px(16)));
    const gy = Math.max(y + px(6), badgeRowBottom);
    drawChip(ctx, gx, gy, tw + px(16), gh, scale, 'rgba(11, 15, 25, 0.6)');
    ctx.fillStyle = GHOST_TEXT;
    ctx.fillText(text, gx + px(8), gy + gh / 2);
  }
  ctx.restore();

  // 4. Live bounding boxes with attached label pills.
  const tagH = px(28);
  const dotR = px(4);
  for (const box of hud.renderedBoxes) {
    const [bx, by, bw, bh] = box.boxPixels;
    const radius = px(10);

    ctx.save();
    roundedRectPath(ctx, bx, by, bw, bh, radius);
    ctx.globalAlpha = box.isThreat ? 0.14 : 0.07;
    ctx.fillStyle = box.color;
    ctx.fill();
    ctx.globalAlpha = box.isThreat ? 1 : 0.6;
    ctx.strokeStyle = box.color;
    ctx.lineWidth = px(box.isThreat ? 4 : 1.5);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    ctx.lineWidth = px(box.isThreat ? 5 : 3.5);
    drawCornerBrackets(ctx, bx, by, bw, bh, radius, px(18));
    ctx.restore();

    const tag = `${box.isThreat ? '⚠ ' : ''}${box.label} · ${SECTOR_NAME[box.sector]} · ${PROXIMITY_NAME[box.proximity]}`;
    ctx.font = `600 ${px(LABEL_PX)}px ${SANS}`;
    const textW = ctx.measureText(tag).width;
    const padL = px(10);
    const gap = px(8);
    const padR = px(12);
    const tagW = padL + dotR * 2 + gap + textW + padR;
    // Above the box when there is room, otherwise just inside it; never under the badge row.
    const above = by - tagH - px(4);
    const tagY = above >= badgeRowBottom ? above : Math.max(by + px(4), badgeRowBottom);
    const tagX = Math.min(Math.max(0, bx), Math.max(0, w - tagW));
    drawChip(
      ctx,
      tagX,
      tagY,
      tagW,
      tagH,
      scale,
      CHIP_FILL_STRONG,
      box.isThreat ? DRISHTI_CONFIG.DISPLAY.COLOR_ALERT : CHIP_STROKE,
    );
    ctx.beginPath();
    ctx.arc(tagX + padL + dotR, tagY + tagH / 2, dotR, 0, Math.PI * 2);
    ctx.fillStyle = box.color;
    ctx.fill();
    ctx.fillStyle = box.isThreat ? '#FCA5A5' : DRISHTI_CONFIG.DISPLAY.COLOR_TEXT;
    ctx.fillText(tag, tagX + padL + dotR * 2 + gap, tagY + tagH / 2);
  }

  // 5. Telemetry pill, bottom-left (backend dropped on narrow canvases).
  const narrow = w < px(480);
  const parts = [
    `${telemetry.fps.toFixed(1)} FPS`,
    `${Math.round(telemetry.frameMs)} ms`,
    telemetry.tensors !== null ? `${telemetry.tensors} tensors` : null,
    telemetry.backend && !narrow ? telemetry.backend.replace(/^webgl$/i, 'WebGL') : null,
  ].filter((p): p is string => p !== null);
  const strip = parts.join(' · ');
  ctx.font = `600 ${px(LABEL_PX)}px ${SANS}`;
  const sw = ctx.measureText(strip).width;
  const stripH = px(28);
  const stripPad = px(12);
  const stripX = px(10);
  const stripY = h - stripH - px(10);
  drawChip(ctx, stripX, stripY, sw + stripPad * 2, stripH, scale);
  ctx.fillStyle = DRISHTI_CONFIG.DISPLAY.COLOR_MUTED;
  ctx.fillText(strip, stripX + stripPad, stripY + stripH / 2);
}
