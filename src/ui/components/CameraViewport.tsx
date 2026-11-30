import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CameraIcon, ShieldLockIcon } from './icons';

interface CameraViewportProps {
  videoRef: React.RefObject<HTMLVideoElement>;
  curtainEnabled: boolean;
  cameraActive: boolean;
  emergency: boolean;
  /** Overlay layer (Evaluator HUD canvas). */
  children?: ReactNode;
}

/**
 * Live rear-camera feed with the privacy curtain blackout (UI brief §3, §4.6).
 * The stage takes the camera's intrinsic aspect ratio and is letterboxed into the available
 * space, so the video is never cropped or stretched and HUD boxes (normalized to the full
 * frame) land exactly on their objects, including 3:4 portrait phone streams.
 */
export function CameraViewport({
  videoRef,
  curtainEnabled,
  cameraActive,
  emergency,
  children,
}: CameraViewportProps) {
  const areaRef = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(4 / 3);
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const update = (): void => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setAspect(video.videoWidth / video.videoHeight);
      }
    };
    video.addEventListener('loadedmetadata', update);
    video.addEventListener('resize', update);
    return () => {
      video.removeEventListener('loadedmetadata', update);
      video.removeEventListener('resize', update);
    };
  }, [videoRef]);

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const fit = (): void => {
      const { clientWidth: w, clientHeight: h } = area;
      if (w === 0 || h === 0) return;
      const width = Math.min(w, h * aspect);
      setStage({ width: Math.floor(width), height: Math.floor(width / aspect) });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(area);
    return () => {
      observer.disconnect();
    };
  }, [aspect]);

  return (
    <section
      aria-label="Camera Evaluator Viewport"
      className="flex min-h-0 min-w-0 flex-1 basis-0 px-3 pt-3 lg:px-0 lg:pt-0"
    >
      <div
        ref={areaRef}
        className="flex min-h-0 min-w-0 flex-1 items-center justify-center lg:items-start"
      >
        <div
          style={
            stage
              ? { width: stage.width, height: stage.height }
              : { width: '100%', aspectRatio: '4 / 3' }
          }
          className={`shadow-glass relative isolate overflow-hidden rounded-[24px] border bg-black transition-[box-shadow,border-color] duration-200 ${
            emergency ? 'border-emergency ring-emergency ring-2' : 'border-hairline-strong'
          }`}
        >
          <video
            ref={videoRef}
            id="camera-stream"
            playsInline
            muted
            aria-hidden="true"
            className={`absolute inset-0 size-full object-fill ${curtainEnabled ? 'invisible' : ''}`}
          />
          {!curtainEnabled && children}
          {/* Inner hairline + soft vignette: gives the glass-panel depth without touching HUD alignment. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.06),inset_0_0_48px_rgb(0_0_0/0.45)]"
          />
          {!cameraActive && !curtainEnabled && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-4 text-center">
              <div className="dv-glass relative flex size-16 items-center justify-center rounded-full">
                <CameraIcon size={28} className="text-text" />
              </div>
              <div className="flex items-center gap-2.5">
                <span className="dv-spinner size-4! border-2!" aria-hidden="true" />
                <p className="text-muted text-base font-medium">Starting camera…</p>
              </div>
            </div>
          )}
          {curtainEnabled && (
            <div
              data-testid="privacy-curtain"
              className="absolute inset-0 flex items-center justify-center bg-black p-4"
            >
              <div className="dv-glass rounded-card flex max-w-md flex-col items-center gap-4 px-6 py-7 text-center sm:px-8">
                <div className="bg-primary-soft text-primary flex size-14 items-center justify-center rounded-full ring-1 ring-[rgb(250_204_21/0.25)]">
                  <ShieldLockIcon size={28} />
                </div>
                <p className="text-primary text-xl font-semibold tracking-tight">
                  Camera privacy curtain active
                </p>
                <p className="text-text text-base leading-relaxed">
                  Camera blanked for privacy. Say “Parda hatao” to resume.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
