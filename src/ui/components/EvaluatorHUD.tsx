import { useEffect, useRef, useState } from 'react';
import type { DetectedObjectRecord } from '../../contracts';
import { computeHudState } from '../hud/hudModel';
import { renderHud, type HudTelemetry } from '../hud/renderHud';

interface EvaluatorHUDProps {
  active: readonly DetectedObjectRecord[];
  decay: readonly DetectedObjectRecord[];
  isCurtainActive: boolean;
  isEmergencyAlertActive: boolean;
  hazardTrackId: string | null;
  telemetry: HudTelemetry;
}

/** Transparent canvas overlay aligned 1:1 with the video frame (normalized coordinates). */
export function EvaluatorHUD(props: EvaluatorHUDProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, dpr: 1 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      setSize({
        width: Math.round(entry.contentRect.width * dpr),
        height: Math.round(entry.contentRect.height * dpr),
        dpr,
      });
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
    };
  }, []);

  const { active, decay, isCurtainActive, isEmergencyAlertActive, hazardTrackId, telemetry } =
    props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;
    if (canvas.width !== size.width) canvas.width = size.width;
    if (canvas.height !== size.height) canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const hud = computeHudState({
      canvasWidth: size.width,
      canvasHeight: size.height,
      active,
      isCurtainActive,
      isEmergencyAlertActive,
      hazardTrackId,
    });
    // Typography scales with the on-screen canvas width (600 CSS px ≈ 1×), within legible bounds.
    const cssWidth = size.width / size.dpr;
    const sizeFactor = Math.min(1.25, Math.max(0.8, cssWidth / 600));
    renderHud(ctx, hud, decay, Date.now(), telemetry, size.dpr * sizeFactor);
  }, [size, active, decay, isCurtainActive, isEmergencyAlertActive, hazardTrackId, telemetry]);

  return (
    <canvas
      ref={canvasRef}
      id="hud-canvas"
      data-box-count={isCurtainActive ? 0 : active.length}
      data-labels={
        isCurtainActive ? '' : active.map((r) => `${r.label}:${r.spatial.sector}`).join(',')
      }
      data-tensor-count={telemetry.tensors ?? ''}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}
