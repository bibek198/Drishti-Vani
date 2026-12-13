import { useCallback, useEffect, useRef, useState } from 'react';
import type { Draw } from './dots';
import { fitCanvas, makeLayout, paintDots, rasterize } from './dots';

/**
 * Opening scene: on a black dot-matrix screen, a person walks with a white cane, each tap of the
 * cane sending out a faint echo. Starting at the centre, the walker heads right, leaves the
 * screen, comes back in from the left, and keeps looping until a click, tap or key press; then
 * the screen vanishes pixel by pixel from the centre outwards, revealing the page beneath. Plays once per page load, never with reduced motion, and is hidden
 * from assistive technology (it carries no information the page does not).
 */

/** Walking speed in dots per second, matched to the stride so the feet do not slide. */
const SPEED = 24;
const OUT_MS = 900;
/** The exit eats the screen in square blocks this many dots wide. */
const BLOCK = 4;
/** Width, in blocks, of the soft edge where blocks shrink away during the exit. */
const EDGE = 2.5;
const BG = '#0E0E0E';
/** One step; the cane taps the ground once per step. */
const STEP_MS = 520;
const ECHO_MS = 700;

/** The figure is drawn in a box of BOX_W × BOX_H dots, feet on row GROUND. */
const BOX_W = 36;
const BOX_H = 40;
const GROUND = 38;
const CANE_TIP_X = 29;

const RED = '#D71921';

/** Plays at most once per page load: not again when coming back from the app. */
let played = false;

type Pt = readonly [number, number];

const along = (from: Pt, angle: number, length: number): Pt => [
  from[0] + Math.sin(angle) * length,
  from[1] + Math.cos(angle) * length,
];

const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

interface Pose {
  body: Draw;
  band: Draw;
}

/** The walker at time `t` (ms): legs, swinging arm, and the cane sweeping ahead and tapping. */
function pose(t: number): Pose {
  const phase = (t / STEP_MS) * Math.PI;
  const stepFrac = (t % STEP_MS) / STEP_MS;
  const hip: Pt = [12, 21.6 + 0.6 * Math.abs(Math.sin(phase))];
  const shoulder: Pt = [13.4, 11.6 + 0.6 * Math.abs(Math.sin(phase))];
  const head: Pt = [14.6, shoulder[1] - 4.6];

  const leg = (p: number): [Pt, Pt] => {
    const swing = 0.42 * Math.sin(p);
    const bend = 0.7 * Math.max(0, Math.cos(p));
    const knee = along(hip, swing, 8);
    return [knee, along(knee, swing - bend, 8.2)];
  };

  const backElbow = along(shoulder, -0.4 * Math.sin(phase), 5);
  const backHand = along(backElbow, -0.4 * Math.sin(phase) + 0.3, 4.6);
  const caneElbow: Pt = [shoulder[0] + 2.6, shoulder[1] + 4.6];
  const hand: Pt = [shoulder[0] + 6.4, shoulder[1] + 7.6];
  // The cane sweeps forward and lifts a little mid-step, touching down as each step ends.
  const tip: Pt = [CANE_TIP_X + (stepFrac - 0.5) * 3, GROUND - Math.sin(stepFrac * Math.PI) * 1.6];

  const line = (ctx: CanvasRenderingContext2D, width: number, ...pts: Pt[]): void => {
    ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };
  const begin = (ctx: CanvasRenderingContext2D, w: number): void => {
    ctx.scale(w / BOX_W, w / BOX_W);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  };

  const body: Draw = (ctx, w) => {
    begin(ctx, w);
    const [kneeA, footA] = leg(phase);
    const [kneeB, footB] = leg(phase + Math.PI);
    line(ctx, 2.3, hip, kneeB, footB);
    line(ctx, 2, shoulder, backElbow, backHand);
    line(ctx, 3.4, hip, shoulder);
    line(ctx, 2.3, hip, kneeA, footA);
    line(ctx, 2, shoulder, caneElbow, hand);
    line(ctx, 1.1, hand, tip);
    ctx.beginPath();
    ctx.arc(head[0], head[1], 3.2, 0, Math.PI * 2);
    ctx.fill();
  };
  // The red band near the foot of a white cane.
  const band: Draw = (ctx, w) => {
    begin(ctx, w);
    line(ctx, 1.4, lerp(hand, tip, 0.72), lerp(hand, tip, 0.86));
  };
  return { body, band };
}

/** A stable pseudo-random value per dot, for the ragged edge of the exit. */
const noise = (c: number, r: number): number => {
  const s = Math.sin(c * 12.9898 + r * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

export function Intro() {
  const [stage, setStage] = useState<'walk' | 'out' | 'done'>(() =>
    played || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'done' : 'walk',
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const outAt = useRef(0);
  const done = stage === 'done';

  const leave = useCallback(() => {
    setStage((s) => (s === 'walk' ? 'out' : s));
  }, []);

  useEffect(() => {
    played = true;
  }, []);

  useEffect(() => {
    if (stage !== 'out') return;
    outAt.current = performance.now();
    const id = window.setTimeout(() => {
      setStage('done');
    }, OUT_MS);
    return () => {
      window.clearTimeout(id);
    };
  }, [stage]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (done || !canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    let layout = makeLayout(1, 1, 7);
    let levels = new Float32Array(1);
    const size = (): void => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx = fitCanvas(canvas, w, h);
      layout = makeLayout(w, h, w < 560 ? 5 : 7);
      levels = new Float32Array(layout.cols * layout.rows);
    };
    size();

    const start = performance.now();
    const echoes: { c: number; r: number; at: number }[] = [];
    let lastStep = 0;
    let frame = 0;

    const draw = (now: number): void => {
      frame = requestAnimationFrame(draw);
      if (!ctx) return;
      const t = now - start;
      const { cols, rows } = layout;
      const out = outAt.current ? Math.min(1, (now - outAt.current) / OUT_MS) : 0;
      levels.fill(0);

      // Where the walker is: from the centre to the right edge, then in again from the left.
      const lap = cols + BOX_W;
      const boxX = Math.round(((cols / 2 - BOX_W / 2 + BOX_W + (SPEED * t) / 1000) % lap) - BOX_W);
      const groundRow = Math.min(rows - 3, Math.round(rows * 0.6));
      const boxY = groundRow - GROUND;

      // Tactile paving under the feet: a dim dashed line the feet and cane tip stand on.
      for (let c = 0; c < cols; c++) {
        if (c % 3 !== 2) levels[groundRow * cols + c] = 0.22;
      }

      // An echo each time the cane touches down.
      const step = Math.floor(t / STEP_MS);
      if (step > lastStep) {
        lastStep = step;
        echoes.push({ c: boxX + CANE_TIP_X, r: groundRow, at: now });
        if (echoes.length > 4) echoes.shift();
      }
      for (const echo of echoes) {
        const age = (now - echo.at) / ECHO_MS;
        if (age >= 1) continue;
        const radius = 2 + age * 16;
        const span = Math.ceil(radius + 2);
        for (let r = echo.r - span; r <= echo.r; r++) {
          for (let c = echo.c - span; c <= echo.c + span; c++) {
            if (r < 0 || c < 0 || c >= cols) continue;
            const ring = 1 - Math.abs(Math.hypot(c - echo.c, r - echo.r) - radius) / 1.1;
            if (ring <= 0) continue;
            const i = r * cols + c;
            levels[i] = Math.max(levels[i] ?? 0, ring * (1 - age) * 0.7);
          }
        }
      }

      const figure = pose(t);
      const body = rasterize(BOX_W, BOX_H, figure.body, 0.4);
      const band = rasterize(BOX_W, BOX_H, figure.band, 0.4);
      const red: [number, number][] = [];
      for (let y = 0; y < BOX_H; y++) {
        for (let x = 0; x < BOX_W; x++) {
          const c = boxX + x;
          const r = boxY + y;
          if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
          if (band[y * BOX_W + x]) red.push([c, r]);
          else if (body[y * BOX_W + x]) levels[r * cols + c] = 1;
        }
      }

      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
      paintDots(ctx, layout, levels, 'ink');
      const { pitch, offX, offY, radius } = layout;
      ctx.fillStyle = RED;
      ctx.beginPath();
      for (const [c, r] of red) {
        const x = offX + c * pitch + pitch / 2;
        const y = offY + r * pitch + pitch / 2;
        ctx.moveTo(x + radius, y);
        ctx.arc(x, y, radius, 0, Math.PI * 2);
      }
      ctx.fill();
      if (out > 0) vanish(ctx, out);
    };

    /**
     * Exit: a hole opens at the centre and spreads outwards. Along its edge every square of the
     * screen is eaten from its middle, so the black breaks into a shrinking lattice of pixels
     * before it is gone. Erased squares overlap a little so no seams are left behind.
     */
    const vanish = (ctx: CanvasRenderingContext2D, out: number): void => {
      const { cols, rows, pitch, offX, offY } = layout;
      const size = pitch * BLOCK;
      // Whole blocks, centred on the screen, with a spare ring so the edges are covered too.
      const bcols = Math.ceil(cols / BLOCK / 2) * 2 + 2;
      const brows = Math.ceil(rows / BLOCK / 2) * 2 + 2;
      const x0 = offX + (cols * pitch) / 2 - (bcols * size) / 2;
      const y0 = offY + (rows * pitch) / 2 - (brows * size) / 2;
      const p = Math.min(1, out / 0.9);
      const eased = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      const front = eased * (Math.hypot(bcols / 2, brows / 2) + EDGE + 1);
      const hole = new Path2D();
      for (let r = 0; r < brows; r++) {
        for (let c = 0; c < bcols; c++) {
          const d =
            Math.hypot(c + 0.5 - bcols / 2, r + 0.5 - brows / 2) + (noise(c, r) - 0.5) * 1.2;
          const intact = (d - (front - EDGE)) / EDGE;
          if (intact >= 1) continue;
          const side = intact <= 0 ? size + 1 : size * (1 - intact) * 1.05;
          const x = x0 + c * size + size / 2;
          const y = y0 + r * size + size / 2;
          hole.rect(x - side / 2, y - side / 2, side, side);
        }
      }
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fill(hole);
      ctx.globalCompositeOperation = 'source-over';
    };
    frame = requestAnimationFrame(draw);

    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    window.addEventListener('resize', size);
    window.addEventListener('keydown', leave);
    return () => {
      cancelAnimationFrame(frame);
      root.style.overflow = overflow;
      window.removeEventListener('resize', size);
      window.removeEventListener('keydown', leave);
    };
  }, [done, leave]);

  if (done) return null;
  return (
    <div
      aria-hidden="true"
      onPointerDown={leave}
      // Once leaving, the canvas paints its own black, so the hole it opens shows the page.
      className={`fixed inset-0 z-50 cursor-pointer ${
        stage === 'out' ? 'pointer-events-none' : 'bg-[#0E0E0E]'
      }`}
    >
      <canvas ref={canvasRef} className="block" />
      <p
        className={`absolute inset-x-0 bottom-[max(28px,var(--dv-safe-bottom,0px))] m-0 text-center font-mono text-[11px] tracking-[2px] text-screen-muted uppercase transition-opacity duration-200 ${
          stage === 'out' ? 'opacity-0' : ''
        }`}
      >
        Tap anywhere to begin
      </p>
    </div>
  );
}
