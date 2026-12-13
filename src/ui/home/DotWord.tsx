import { useEffect, useRef, useState } from 'react';
import { rasterize, textDraw } from './dots';

interface DotWordProps {
  /** Text in any script; drawn as dots to match the Doto wordmark. */
  text: string;
  lang: string;
  /** Height of the box the word is sampled in (CSS px); the canvas is cropped to the ink. */
  height: number;
  /** Dot spacing in CSS px (Doto at 26px is about 2.7). */
  pitch: number;
  color?: string;
  /** Coverage needed to light a dot; lower keeps thin strokes. */
  threshold?: number;
}

const FONT_PROBE = '400 40px "Noto Sans Devanagari"';

/**
 * A word set in dots, for scripts the Doto font does not cover (Devanagari in the wordmark).
 * The canvas is decorative; the real text is beside it for screen readers.
 */
export function DotWord({
  text,
  lang,
  height,
  pitch,
  color = '#EDEDED',
  threshold = 0.34,
}: DotWordProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void document.fonts.load(FONT_PROBE, text).then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [text]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !ready) return;
    const rows = Math.round(height / pitch);
    const wide = rows * Math.max(4, text.length * 2);
    const grid = rasterize(wide, rows, textDraw(text, 0.96), threshold);

    // Crop to the lit dots, so the canvas is exactly the ink (its bottom is the baseline).
    let left = wide;
    let right = -1;
    let top = rows;
    let bottom = -1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < wide; c++) {
        if (grid[r * wide + c]) {
          left = Math.min(left, c);
          right = Math.max(right, c);
          top = Math.min(top, r);
          bottom = Math.max(bottom, r);
        }
      }
    }
    if (right < left) return;
    const cols = right - left + 1;
    const inkRows = bottom - top + 1;

    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = cols * pitch;
    const h = inkRows * pitch;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color;
    const r = pitch * 0.4;
    ctx.beginPath();
    for (let row = 0; row < inkRows; row++) {
      for (let c = 0; c < cols; c++) {
        if (!grid[(top + row) * wide + left + c]) continue;
        const x = c * pitch + pitch / 2;
        const y = row * pitch + pitch / 2;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }, [ready, text, height, pitch, color, threshold]);

  return (
    <>
      <canvas ref={canvasRef} aria-hidden="true" className="inline-block" />
      <span lang={lang} className="sr-only">
        {text}
      </span>
    </>
  );
}
