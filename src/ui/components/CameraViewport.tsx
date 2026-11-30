import { useEffect, useRef, useState, type ReactNode } from 'react';

interface CameraViewportProps {
  videoRef: React.RefObject<HTMLVideoElement>;
  curtainEnabled: boolean;
  cameraActive: boolean;
  emergency: boolean;
  /** Overlay layer (Evaluator HUD canvas). */
  children?: ReactNode;
}

function ShieldIcon() {
  return (
    <svg viewBox="0 0 24 24" className="text-primary size-16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 2 4 5v6c0 5.25 3.4 10.15 8 11 4.6-.85 8-5.75 8-11V5l-8-3Zm0 6a2.5 2.5 0 0 1 2.5 2.5V12h.5a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h.5v-1.5A2.5 2.5 0 0 1 12 8Zm0 1.5a1 1 0 0 0-1 1V12h2v-1.5a1 1 0 0 0-1-1Z"
      />
    </svg>
  );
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
      className="flex min-h-[34dvh] flex-1 shrink-0 basis-0 px-3 pt-3"
    >
      <div ref={areaRef} className="flex min-h-0 flex-1 items-center justify-center">
        <div
          style={
            stage
              ? { width: stage.width, height: stage.height }
              : { width: '100%', aspectRatio: '4 / 3' }
          }
          className={`relative overflow-hidden rounded-xl border-2 bg-black ${
            emergency ? 'border-emergency' : 'border-border'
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
          {!cameraActive && !curtainEnabled && (
            <div className="text-muted absolute inset-0 flex items-center justify-center text-base font-bold">
              Starting camera…
            </div>
          )}
          {curtainEnabled && (
            <div
              data-testid="privacy-curtain"
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black p-4 text-center"
            >
              <ShieldIcon />
              <p className="text-primary text-xl font-extrabold">CAMERA PRIVACY CURTAIN ACTIVE</p>
              <p className="text-text text-base font-bold">
                Camera blanked for privacy. Say “Parda hatao” to resume.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
