/**
 * Dot-matrix primitives for the home page: rasterise any drawing (including Indic text) onto a
 * coarse dot grid, and a batched canvas painter.
 */

export type Tone = 'ink' | 'dim' | 'red';

export interface DotLayout {
  cols: number;
  rows: number;
  pitch: number;
  offX: number;
  offY: number;
  radius: number;
}

export type Draw = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

/** Hi-res samples per dot edge: coverage is averaged, so glyph edges land cleanly on the grid. */
const SAMPLE = 6;

const FONT_STACK =
  '"Space Grotesk", "Noto Sans Devanagari", "Noto Sans Gujarati", "Noto Sans Tamil", "Nirmala UI", "Noto Sans", system-ui, sans-serif';

export function makeLayout(width: number, height: number, pitch: number): DotLayout {
  const cols = Math.max(1, Math.floor(width / pitch));
  const rows = Math.max(1, Math.floor(height / pitch));
  return {
    cols,
    rows,
    pitch,
    offX: (width - cols * pitch) / 2,
    offY: (height - rows * pitch) / 2,
    radius: pitch * 0.32,
  };
}

/** Size a canvas to CSS px × device pixels and return a context drawing in CSS px. */
export function fitCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): CanvasRenderingContext2D | null {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** Draw at SAMPLE× resolution, then mark each dot lit where coverage ≥ threshold. */
export function rasterize(cols: number, rows: number, draw: Draw, threshold = 0.42): Uint8Array {
  const out = new Uint8Array(cols * rows);
  const w = cols * SAMPLE;
  const h = rows * SAMPLE;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  draw(ctx, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const full = SAMPLE * SAMPLE * 255;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      for (let y = 0; y < SAMPLE; y++) {
        let p = ((r * SAMPLE + y) * w + c * SAMPLE) * 4 + 3;
        for (let x = 0; x < SAMPLE; x++, p += 4) sum += data[p] ?? 0;
      }
      out[r * cols + c] = sum / full >= threshold ? 1 : 0;
    }
  }
  return out;
}

/** Greedy word wrap into at most `n` lines of roughly equal length. */
function wrap(text: string, n: number): string[] {
  const words = text.split(' ');
  if (n === 1 || words.length < n) return [text];
  const target = text.length / n;
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && line.length + 1 + word.length > target * 1.15 && lines.length < n - 1) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  lines.push(line);
  return lines;
}

/** A draw function that fits `text` into the grid, centred, as large as legibly possible. */
export function textDraw(text: string, fill = 0.8): Draw {
  return (ctx, w, h) => {
    const maxW = w * 0.92;
    const maxH = h * fill;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let best = { size: 0, lines: [text] };
    for (let n = 1; n <= 4; n++) {
      const lines = wrap(text, n);
      if (lines.length < n) break;
      ctx.font = `700 100px ${FONT_STACK}`;
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const size = Math.min(maxH / (lines.length * 1.08), (100 * maxW) / Math.max(1, widest));
      // Prefer fewer lines unless more are clearly bigger.
      if (size > best.size * 1.25) best = { size, lines };
    }
    ctx.font = `700 ${best.size}px ${FONT_STACK}`;
    const n = best.lines.length;
    best.lines.forEach((line, i) => {
      ctx.fillText(line, w / 2, h / 2 + (i - (n - 1) / 2) * best.size * 1.08);
    });
  };
}

// ─────────────── Painter ───────────────

const STEPS = 8;
const OFF: readonly [number, number, number] = [36, 36, 36];
const LIT: Readonly<Record<Tone, readonly [number, number, number]>> = {
  ink: [237, 237, 237],
  dim: [118, 118, 114],
  red: [215, 25, 33],
};

function ramp(to: readonly [number, number, number]): string[] {
  return Array.from({ length: STEPS }, (_, s) => {
    const t = s / (STEPS - 1);
    const ch = (i: 0 | 1 | 2) => Math.round(OFF[i] + (to[i] - OFF[i]) * t);
    return `rgb(${ch(0)} ${ch(1)} ${ch(2)})`;
  });
}

const PALETTE: Readonly<Record<Tone, string[]>> = {
  ink: ramp(LIT.ink),
  dim: ramp(LIT.dim),
  red: ramp(LIT.red),
};

/**
 * Paint every dot at its level (0–1), batched into a few paths per brightness step. The
 * background is left to CSS. Bright dots get a soft halo.
 */
export function paintDots(
  ctx: CanvasRenderingContext2D,
  layout: DotLayout,
  levels: Float32Array,
  tone: Tone,
): void {
  const { cols, rows, pitch, offX, offY, radius } = layout;
  const paths = Array.from({ length: STEPS }, () => new Path2D());
  const halo = new Path2D();
  const haloR = radius * 2.1;
  for (let r = 0; r < rows; r++) {
    const y = offY + r * pitch + pitch / 2;
    for (let c = 0; c < cols; c++) {
      const lv = levels[r * cols + c] ?? 0;
      const step = Math.min(STEPS - 1, Math.max(0, Math.round(lv * (STEPS - 1))));
      const x = offX + c * pitch + pitch / 2;
      const path = paths[step];
      if (!path) continue;
      path.moveTo(x + radius, y);
      path.arc(x, y, radius, 0, Math.PI * 2);
      if (step >= STEPS - 2) {
        halo.moveTo(x + haloR, y);
        halo.arc(x, y, haloR, 0, Math.PI * 2);
      }
    }
  }
  const palette = PALETTE[tone];
  ctx.globalAlpha = 0.13;
  ctx.fillStyle = palette[STEPS - 1] ?? '#fff';
  ctx.fill(halo);
  ctx.globalAlpha = 1;
  paths.forEach((path, s) => {
    ctx.fillStyle = palette[s] ?? '#fff';
    ctx.fill(path);
  });
}
