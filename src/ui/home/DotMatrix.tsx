import { useEffect, useRef, useState } from 'react';
import { fitCanvas, makeLayout, paintDots, rasterize, textDraw } from './dots';
import type { DotLayout, Tone } from './dots';

export interface DotMessage {
  text: string;
  tone?: Tone;
}

/** CRT power-on: a bright scan line that opens into the full screen. */
const BOOT_MS = 650;
/** Left-to-right sweep when the message changes, plus per-dot jitter. */
const SWEEP_MS = 520;
const JITTER_MS = 260;
const POINTER_RADIUS = 72;

/**
 * Imperative engine behind <DotMatrix>: owns the canvas, the per-dot state and the rAF loop.
 * The loop runs only while motion is on and the screen is on-screen.
 */
class DotScreen {
  private ctx: CanvasRenderingContext2D | null = null;
  private layout: DotLayout | null = null;
  private level = new Float32Array(0);
  private shown = new Float32Array(0);
  private target = new Uint8Array(0);
  private next = new Uint8Array(0);
  private switchAt = new Float64Array(0);
  private message: DotMessage | null = null;
  private motion = true;
  private visible = true;
  private raf = 0;
  private bootAt = performance.now();
  private pointer: { x: number; y: number } | null = null;
  private readonly ro: ResizeObserver;
  private readonly io: IntersectionObserver;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: HTMLElement,
    private readonly pitchFor: (width: number) => number,
    private readonly fill: number,
  ) {
    this.ro = new ResizeObserver(() => {
      this.resize();
    });
    this.ro.observe(host);
    this.io = new IntersectionObserver((entries) => {
      this.visible = entries.some((e) => e.isIntersecting);
      this.kick();
    });
    this.io.observe(host);
    host.addEventListener('pointermove', this.onMove);
    host.addEventListener('pointerleave', this.onLeave);
    // Web fonts (Space Grotesk, Noto Devanagari) change the glyph shapes: re-sample once loaded.
    void document.fonts.ready.then(() => {
      if (!this.disposed) this.rebuild(false);
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    this.host.removeEventListener('pointermove', this.onMove);
    this.host.removeEventListener('pointerleave', this.onLeave);
  }

  setMotion(motion: boolean): void {
    this.motion = motion;
    if (!motion) {
      this.target.set(this.next);
      this.switchAt.fill(0);
      this.level.set(this.target);
      this.pointer = null;
    }
    this.kick();
  }

  show(message: DotMessage): void {
    this.message = message;
    this.rebuild(true);
  }

  private readonly onMove = (event: PointerEvent): void => {
    if (!this.motion) return;
    const rect = this.host.getBoundingClientRect();
    this.pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  private readonly onLeave = (): void => {
    this.pointer = null;
  };

  private resize(): void {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (width === 0 || height === 0) return;
    this.ctx = fitCanvas(this.canvas, width, height);
    this.layout = makeLayout(width, height, this.pitchFor(width));
    const n = this.layout.cols * this.layout.rows;
    if (n !== this.level.length) {
      this.level = new Float32Array(n);
      this.shown = new Float32Array(n);
      this.target = new Uint8Array(n);
      this.next = new Uint8Array(n);
      this.switchAt = new Float64Array(n);
    }
    this.rebuild(false);
  }

  private rebuild(sweep: boolean): void {
    const { layout, message } = this;
    if (!layout || !message) return;
    const grid = rasterize(layout.cols, layout.rows, textDraw(message.text, this.fill));
    const now = performance.now();
    for (let i = 0; i < grid.length; i++) {
      const on = grid[i] ?? 0;
      this.next[i] = on;
      if (!this.motion || !sweep) {
        this.target[i] = on;
        this.switchAt[i] = 0;
        if (!this.motion) this.level[i] = on;
      } else if (on !== this.target[i]) {
        const col = i % layout.cols;
        this.switchAt[i] = now + (col / layout.cols) * SWEEP_MS + Math.random() * JITTER_MS;
      }
    }
    this.kick();
  }

  /** Start the loop, or paint one still frame when motion is off. */
  private kick(): void {
    if (this.disposed) return;
    if (this.motion && this.visible) {
      if (!this.raf) this.raf = requestAnimationFrame(this.frame);
    } else {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.paint(performance.now(), false);
    }
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    this.paint(now, true);
    if (this.motion && this.visible && !this.disposed) {
      this.raf = requestAnimationFrame(this.frame);
    }
  };

  private paint(now: number, animate: boolean): void {
    const { ctx, layout, message } = this;
    if (!ctx || !layout) return;
    const { cols, rows, pitch, offX, offY } = layout;
    const boot = animate ? Math.min(1, (now - this.bootAt) / BOOT_MS) : 1;
    const band = boot * (rows / 2 + 1);
    const mid = (rows - 1) / 2;
    const p = this.pointer;

    for (let i = 0; i < this.level.length; i++) {
      const pending = this.switchAt[i] ?? 0;
      if (pending && now >= pending) {
        this.target[i] = this.next[i] ?? 0;
        this.switchAt[i] = 0;
      }
      const target = this.target[i] ?? 0;
      let lv = this.level[i] ?? 0;
      if (animate) {
        // Dots waiting to switch sparkle: the scramble.
        const goal = this.switchAt[i] ? (Math.random() < 0.07 ? 0.9 : target * 0.55) : target;
        lv += (goal - lv) * 0.24;
        this.level[i] = lv;
      } else {
        lv = target;
      }
      const r = Math.floor(i / cols);
      let shown = Math.abs(r - mid) <= band ? lv : 0;
      if (p) {
        const dx = offX + (i % cols) * pitch + pitch / 2 - p.x;
        const dy = offY + r * pitch + pitch / 2 - p.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < POINTER_RADIUS) shown = Math.max(shown, (1 - d / POINTER_RADIUS) ** 2 * 0.55);
      }
      this.shown[i] = shown;
    }

    const { width, height } = this.canvas.style;
    ctx.clearRect(0, 0, parseFloat(width), parseFloat(height));
    paintDots(ctx, layout, this.shown, message?.tone ?? 'ink');
    if (boot < 0.35) {
      // The scan line of a tube warming up.
      ctx.globalAlpha = 1 - boot / 0.35;
      ctx.fillStyle = '#ededed';
      ctx.fillRect(offX, offY + (rows * pitch) / 2 - 1, cols * pitch, 2);
      ctx.globalAlpha = 1;
    }
  }
}

export interface DotMatrixProps {
  messages: readonly DotMessage[];
  /** Animations on (user switch and prefers-reduced-motion already combined). */
  motion: boolean;
  holdMs?: number;
  pitch?: number;
  /** Pitch under 560px wide. */
  compactPitch?: number;
  /** Share of the screen height the text may fill. */
  fill?: number;
  className?: string;
  onIndexChange?: (index: number) => void;
}

/**
 * A dark dot-matrix display that cycles through messages (any script), sweeping each one in
 * with a scramble. Decorative: give the meaning in nearby text, this canvas is aria-hidden.
 */
export function DotMatrix({
  messages,
  motion,
  holdMs = 2800,
  pitch = 9,
  compactPitch = 6,
  fill = 0.8,
  className = '',
  onIndexChange,
}: DotMatrixProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<DotScreen | null>(null);
  const [index, setIndex] = useState(0);
  const message = messages[index % messages.length] ?? messages[0];
  const messageRef = useRef(message);
  const motionRef = useRef(motion);

  // Latest props for the engine's constructor. Declared first, so it runs before the effect
  // that creates the engine.
  useEffect(() => {
    messageRef.current = message;
    motionRef.current = motion;
  });

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const engine = new DotScreen(canvas, host, (w) => (w < 560 ? compactPitch : pitch), fill);
    engine.setMotion(motionRef.current);
    if (messageRef.current) engine.show(messageRef.current);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [pitch, compactPitch, fill]);

  useEffect(() => {
    engineRef.current?.setMotion(motion);
  }, [motion]);

  useEffect(() => {
    if (message) engineRef.current?.show(message);
  }, [message]);

  useEffect(() => {
    if (!motion || messages.length < 2) return;
    const id = window.setInterval(() => {
      setIndex((i) => (i + 1) % messages.length);
    }, holdMs);
    return () => {
      window.clearInterval(id);
    };
  }, [motion, messages.length, holdMs]);

  useEffect(() => {
    onIndexChange?.(index % messages.length);
  }, [index, messages.length, onIndexChange]);

  return (
    <div ref={hostRef} aria-hidden="true" className={`relative ${className}`}>
      <canvas ref={canvasRef} className="absolute inset-0 block" />
    </div>
  );
}
