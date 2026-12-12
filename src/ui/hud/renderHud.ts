import type { DetectedObjectRecord, EvaluatorHUDState, SpatialSector } from '../../contracts';

export interface HudTelemetry {
  fps: number;
  frameMs: number;
  tensors: number | null;
  backend: string | null;
  /** Active detector kind ('yolo' | 'coco-ssd'); shown as a HUD chip. */
  detector?: string | null;
}

/** HUD chip text for the active detector, or null before the model is ready. */
export function detectorTag(detector: string | null | undefined): string | null {
  if (!detector) return null;
  return detector === 'yolo' ? 'MODEL · YOLO-IN' : `MODEL · ${detector.toUpperCase()}`;
}

/** Space Mono, matching the DOM chips; system mono as fallback. */
const MONO = '"Space Mono", ui-monospace, "SF Mono", Menlo, monospace';

/**
 * Canvas colours are fixed (not theme tokens): the HUD sits on the dark camera screen, so it
 * keeps one monochrome look in every theme, with red reserved for threats.
 */
const WHITE = '#EDEDED';
const WHITE_BRIGHT = '#FFFFFF';
const RED = '#D71921';
const DIVIDER = 'rgba(255, 255, 255, 0.75)';
const PILL_FILL = 'rgba(14, 14, 14, 0.82)';
const PILL_STROKE = 'rgba(255, 255, 255, 0.18)';
const THREAT_PILL_FILL = 'rgba(165, 18, 23, 0.92)'; // #A51217: white text 7.8:1
const GHOST_STROKE = 'rgba(255, 255, 255, 0.35)';
const GHOST_FILL = 'rgba(14, 14, 14, 0.7)';
const GHOST_TEXT = '#BDBDBD';

/** Minimum on-screen (CSS px) type size for every HUD label. */
const LABEL_PX = 14;

/** Space kept clear at the top for the DOM zone chips (CSS px, before scaling). */
const CHIP_ROW_RESERVE = 50;

const SECTOR_SHORT: Readonly<Record<SpatialSector, string>> = {
  LEFT: 'L',
  CENTER: 'C',
  RIGHT: 'R',
};

type Ctx = CanvasRenderingContext2D;

/** Canonical labels are snake_case (`auto_rickshaw`); the HUD shows them as words. */
export function hudLabel(label: string): string {
  return label.replace(/_+/gu, ' ').toUpperCase();
}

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
  fill: string = PILL_FILL,
  stroke: string = PILL_STROKE,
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
 * dashed 35% / 65% dividers, monochrome rounded bounding boxes with corner brackets and label
 * pills (red for threats), and faded decay-horizon ghosts. Zone chips and FPS / MS telemetry
 * are DOM pills in CameraViewport.
 *
 * `scale` = device pixel ratio × a size factor (≥ 1), so one `px(n)` unit is at least one CSS
 * pixel and labels never render below 14 CSS px.
 */
export function renderHud(
  ctx: Ctx,
  hud: EvaluatorHUDState,
  decay: readonly DetectedObjectRecord[],
  now: number,
  scale: number,
  detectorLabel: string | null = null,
): void {
  const { canvasWidth: w, canvasHeight: h } = hud;
  ctx.clearRect(0, 0, w, h);
  if (hud.isCurtainActive) return; // The DOM curtain overlay covers the viewport.

  const px = (n: number): number => n * scale;
  const { leftX, rightX } = hud.sectorDividers;

  // 1. Zone dividers — dashed (8 on / 6 off ≈ 57%), butt caps so the duty cycle stays honest.
  //    AC7: bright white, ≥ 2×scale wide, vertical coverage 30–95% of the pixel column.
  ctx.save();
  ctx.setLineDash([px(8), px(6)]);
  ctx.lineCap = 'butt';
  ctx.strokeStyle = hud.isEmergencyAlertActive ? RED : DIVIDER;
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
  const topReserve = px(CHIP_ROW_RESERVE);

  // 2. Decay-horizon ghosts (temporal memory, 3–8 s): dashed faint outline + "(Ns ago)" pill.
  ctx.save();
  ctx.font = `400 ${px(LABEL_PX)}px ${MONO}`;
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
    const text = `${hudLabel(r.label)} (${ago}S AGO)`;
    const tw = ctx.measureText(text).width;
    const gh = px(24);
    const gx = Math.min(Math.max(0, x + px(6)), Math.max(0, w - tw - px(16)));
    const gy = Math.max(y + px(6), topReserve);
    drawChip(ctx, gx, gy, tw + px(16), gh, scale, GHOST_FILL, PILL_STROKE);
    ctx.fillStyle = GHOST_TEXT;
    ctx.fillText(text, gx + px(8), gy + gh / 2);
  }
  ctx.restore();

  // 3. Live bounding boxes with attached label pills.
  const tagH = px(28);
  for (const box of hud.renderedBoxes) {
    const [bx, by, bw, bh] = box.boxPixels;
    const radius = px(10);
    const close = box.proximity === 'CLOSE';
    const stroke = box.isThreat ? RED : close ? WHITE_BRIGHT : WHITE;

    ctx.save();
    roundedRectPath(ctx, bx, by, bw, bh, radius);
    ctx.globalAlpha = box.isThreat ? 0.16 : close ? 0.08 : 0.05;
    ctx.fillStyle = stroke;
    ctx.fill();
    ctx.globalAlpha = box.isThreat ? 1 : close ? 0.95 : 0.8;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = px(box.isThreat ? 4 : close ? 2.5 : 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    ctx.lineWidth = px(box.isThreat ? 5 : close ? 4 : 3.5);
    drawCornerBrackets(ctx, bx, by, bw, bh, radius, px(18));
    ctx.restore();

    const tag = `${box.isThreat ? '⚠ ' : ''}${hudLabel(box.label)} · ${SECTOR_SHORT[box.sector]} · ${box.proximity}`;
    ctx.font = `${box.isThreat ? 700 : 400} ${px(LABEL_PX)}px ${MONO}`;
    const textW = ctx.measureText(tag).width;
    const padX = px(11);
    const tagW = textW + padX * 2;
    // Above the box when there is room, otherwise just inside it; never under the chip row.
    const above = by - tagH - px(4);
    const tagY = above >= topReserve ? above : Math.max(by + px(4), topReserve);
    const tagX = Math.min(Math.max(0, bx), Math.max(0, w - tagW));
    drawChip(
      ctx,
      tagX,
      tagY,
      tagW,
      tagH,
      scale,
      box.isThreat ? THREAT_PILL_FILL : PILL_FILL,
      box.isThreat ? RED : PILL_STROKE,
    );
    ctx.fillStyle = WHITE_BRIGHT;
    ctx.fillText(tag, tagX + padX, tagY + tagH / 2);
  }

  // 4. Active detector (YOLO-IN / COCO-SSD), a small ghost chip under the zone-chip row.
  if (detectorLabel) {
    ctx.save();
    ctx.font = `400 ${px(LABEL_PX)}px ${MONO}`;
    const dw = ctx.measureText(detectorLabel).width + px(16);
    const dh = px(24);
    const dx = px(8);
    const dy = topReserve;
    drawChip(ctx, dx, dy, dw, dh, scale, GHOST_FILL, PILL_STROKE);
    ctx.fillStyle = GHOST_TEXT;
    ctx.fillText(detectorLabel, dx + px(8), dy + dh / 2);
    ctx.restore();
  }
}
