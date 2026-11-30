import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import type { SpatialSector } from '../../contracts';
import type { InitErrorCode } from '../state/appState';
import type { ZoneActivity } from '../types';
import { CameraIcon, ShieldLockIcon } from './icons';

interface CameraViewportProps {
  videoRef: RefObject<HTMLVideoElement>;
  curtainEnabled: boolean;
  cameraActive: boolean;
  emergency: boolean;
  /** Overlay layer (Evaluator HUD canvas). */
  children?: ReactNode;
  initError: InitErrorCode | null;
  initializing: boolean;
  onRetryCamera: () => void;
  zones: ZoneActivity;
}

const ERROR_COPY: Readonly<Record<InitErrorCode, { title: string; help: string }>> = {
  PERMISSION_DENIED: {
    title: 'Camera blocked',
    help: 'Allow camera access for this site in the browser, then retry.',
  },
  NO_CAMERA: {
    title: 'No camera found',
    help: 'Connect a camera and retry. Voice and the test bench still work.',
  },
  INSECURE_CONTEXT: {
    title: 'Camera needs HTTPS',
    help: 'Open the HTTPS link or localhost to use the camera.',
  },
  MODEL_LOAD_FAILED: {
    title: 'Vision model didn’t load',
    help: 'Check the connection (needed on first load), then retry.',
  },
  UNKNOWN: {
    title: 'Camera problem',
    help: 'Something went wrong starting the camera. Try again.',
  },
};

/** Zone columns, matching the 35% / 65% HUD dividers. */
const ZONE_COLUMNS: ReadonlyArray<[SpatialSector, string]> = [
  ['LEFT', 'left-0 w-[35%]'],
  ['CENTER', 'left-[35%] w-[30%]'],
  ['RIGHT', 'left-[65%] w-[35%]'],
];

const CORNERS = [
  'top-3 left-3 border-t-2 border-l-2 rounded-tl-md',
  'top-3 right-3 border-t-2 border-r-2 rounded-tr-md',
  'bottom-3 right-3 border-b-2 border-r-2 rounded-br-md',
  'bottom-3 left-3 border-b-2 border-l-2 rounded-bl-md',
] as const;

/**
 * Live rear-camera feed with zone tints, HUD overlay and the Parda privacy curtain.
 * The stage takes the camera's intrinsic aspect ratio and is letterboxed into the frame,
 * so the video (object-fill) is never cropped or stretched and HUD boxes, normalized to the
 * full frame, land exactly on their objects, including 3:4 portrait phone streams.
 */
export function CameraViewport({
  videoRef,
  curtainEnabled,
  cameraActive,
  emergency,
  children,
  initError,
  initializing,
  onRetryCamera,
  zones,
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
    update();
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

  const error = initError ? ERROR_COPY[initError] : null;
  const showLoading = !error && initializing;
  const showStarting = !error && !initializing && !cameraActive;
  const areaStyle = { '--dv-cam-aspect': String(aspect) } as CSSProperties;

  return (
    <section
      aria-label="Camera view"
      className={`dv-card relative isolate overflow-hidden rounded-xl transition-shadow duration-200 ${
        emergency ? 'ring-[3px] ring-[#ef4444]' : ''
      }`}
    >
      {/* Frame: ~4:3 on phones; camera aspect on desktop, capped to the viewport height. */}
      <div
        ref={areaRef}
        style={areaStyle}
        className="relative flex aspect-[4/3] w-full items-center justify-center bg-black lg:aspect-[var(--dv-cam-aspect)] lg:max-h-[calc(100dvh-220px)]"
      >
        <div
          style={
            stage ? { width: stage.width, height: stage.height } : { width: '100%', height: '100%' }
          }
          className="relative overflow-hidden"
        >
          <video
            ref={videoRef}
            id="camera-stream"
            playsInline
            muted
            aria-hidden="true"
            className={`absolute inset-0 size-full object-fill ${curtainEnabled ? 'invisible' : ''}`}
          />

          {/* Zone tints: above the video, below the HUD canvas. */}
          {!curtainEnabled && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              {ZONE_COLUMNS.map(([sector, position]) => (
                <div key={sector} className={`absolute inset-y-0 ${position}`}>
                  <div className="absolute inset-0 bg-linear-to-b from-white/[0.04] via-transparent to-white/[0.03]" />
                  <div
                    className={`absolute inset-0 bg-linear-to-b from-[rgb(250_204_21/0.14)] via-[rgb(250_204_21/0.08)] to-[rgb(250_204_21/0.12)] shadow-[inset_0_0_40px_rgb(250_204_21/0.22)] transition-opacity duration-200 ${
                      zones[sector] ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                </div>
              ))}
            </div>
          )}

          {!curtainEnabled && children}

          {/* Decorative HUD corner brackets. */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            {CORNERS.map((pos) => (
              <span key={pos} className={`absolute size-6 border-accent ${pos}`} />
            ))}
          </div>
        </div>

        {showLoading && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div aria-hidden="true" className="dv-skeleton absolute inset-0" />
            <div
              role="status"
              className="dv-raised relative flex max-w-sm flex-col items-center gap-3 rounded-lg px-6 py-5 text-center"
            >
              <span className="dv-spinner size-7! border-[3px]!" aria-hidden="true" />
              <p className="text-fg text-lg font-semibold tracking-tight">
                Initializing sensors &amp; models
              </p>
              <p className="text-fg-secondary text-base">Loading the on-device vision model</p>
            </div>
          </div>
        )}

        {showStarting && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div role="status" className="dv-raised flex items-center gap-3 rounded-pill px-5 py-3">
              <span className="dv-spinner" aria-hidden="true" />
              <p className="text-fg text-base font-medium">Starting camera…</p>
            </div>
          </div>
        )}

        {error && (
          <div className="bg-surface-1 absolute inset-0 flex items-center justify-center p-4">
            <div className="dv-raised flex max-w-sm flex-col items-center gap-3 rounded-lg px-6 py-6 text-center">
              <div className="bg-accent-soft text-accent-text flex size-14 items-center justify-center rounded-full">
                <CameraIcon size={28} />
              </div>
              <p className="text-fg text-xl font-semibold tracking-tight">{error.title}</p>
              <p className="text-fg-secondary text-base">{error.help}</p>
              <button
                type="button"
                onClick={onRetryCamera}
                className="dv-focus bg-accent text-on-accent mt-1 inline-flex min-h-12 items-center justify-center gap-2 rounded-pill px-6 text-base font-semibold transition-[filter] duration-150 hover:brightness-95 active:brightness-90"
              >
                <CameraIcon size={20} />
                Retry camera
              </button>
            </div>
          </div>
        )}

        {/* Parda curtain: two opaque panels slide in from the sides (320ms; reduced-motion
            handled globally). Stays mounted so it can also slide out. */}
        <div
          data-testid={curtainEnabled ? 'privacy-curtain' : undefined}
          aria-hidden={!curtainEnabled}
          className={`absolute inset-0 z-10 overflow-hidden ${
            curtainEnabled ? '' : 'pointer-events-none'
          }`}
        >
          <div
            className={`bg-surface-0 absolute inset-y-0 left-0 w-[calc(50%+1px)] transition-transform duration-[320ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] ${
              curtainEnabled ? 'translate-x-0' : '-translate-x-full'
            }`}
          />
          <div
            className={`bg-surface-0 absolute inset-y-0 right-0 w-[calc(50%+1px)] transition-transform duration-[320ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] ${
              curtainEnabled ? 'translate-x-0' : 'translate-x-full'
            }`}
          />
          <div
            className={`absolute inset-0 flex items-center justify-center p-4 transition-[opacity,visibility] duration-[320ms] ${
              curtainEnabled ? 'visible opacity-100' : 'invisible opacity-0'
            }`}
          >
            <div className="dv-raised flex max-w-md flex-col items-center gap-3 rounded-lg px-6 py-7 text-center sm:px-8">
              <div className="bg-accent-soft text-accent-text flex size-16 items-center justify-center rounded-full">
                <ShieldLockIcon size={32} />
              </div>
              <p className="text-fg text-2xl font-bold tracking-tight">Camera hidden</p>
              <p className="text-fg-secondary text-base leading-relaxed">
                Parda is on. Nothing is seen or recorded. Say “Parda hatao” to resume.
              </p>
            </div>
          </div>
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {curtainEnabled ? 'Camera hidden' : 'Camera visible'}
      </p>
    </section>
  );
}
