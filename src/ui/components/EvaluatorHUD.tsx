import { useEffect, useRef, useState } from 'react';
import type { DetectedObjectRecord } from '../../contracts';
import { computeHudState } from '../hud/hudModel';
import { detectorTag, renderHud, type HudTelemetry } from '../hud/renderHud';

interface EvaluatorHUDProps {
  active: readonly DetectedObjectRecord[];
  decay: readonly DetectedObjectRecord[];
  isCurtainActive: boolean;
  isEmergencyAlertActive: boolean;
  hazardTrackId: string | null;
  telemetry: HudTelemetry;
}

/**
 * Transparent canvas overlay aligned 1:1 with the video frame (normalized coordinates).
 * `telemetry` feeds `data-tensor-count`, `data-detector` and the detector chip; FPS / MS are
 * DOM pills in CameraViewport.
 */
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
  const detectorChip = detectorTag(telemetry.detector);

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
    // Typography grows with the on-screen canvas width (≥ 720 CSS px → up to 1.25×) but never
    // shrinks below 1×, so HUD labels stay ≥ 14 CSS px even on a 360 px phone.
    const cssWidth = size.width / size.dpr;
    const sizeFactor = Math.min(1.25, Math.max(1, cssWidth / 720));
    renderHud(ctx, hud, decay, Date.now(), size.dpr * sizeFactor, detectorChip);
  }, [size, active, decay, isCurtainActive, isEmergencyAlertActive, hazardTrackId, detectorChip]);

  return (
    <canvas
      ref={canvasRef}
      id="hud-canvas"
      data-box-count={isCurtainActive ? 0 : active.length}
      data-labels={
        isCurtainActive ? '' : active.map((r) => `${r.label}:${r.spatial.sector}`).join(',')
      }
      data-tensor-count={telemetry.tensors ?? ''}
      data-detector={telemetry.detector ?? ''}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}
