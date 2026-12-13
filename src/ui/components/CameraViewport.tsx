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
  /** Detection loop rate, shown in the bottom-left FPS pill. */
  fps?: number;
  /** Last frame's processing time, shown in the bottom-left MS pill. */
  frameMs?: number;
}

const ERROR_REASON: Readonly<Record<InitErrorCode, string>> = {
  PERMISSION_DENIED: 'CAMERA PERMISSION DENIED',
  NO_CAMERA: 'NO CAMERA FOUND',
  INSECURE_CONTEXT: 'NEEDS HTTPS OR LOCALHOST',
  MODEL_LOAD_FAILED: 'VISION MODEL DID NOT LOAD',
  UNKNOWN: 'CAMERA ERROR',
};

/** Zone columns, matching the 35% / 65% HUD dividers. */
const ZONES: ReadonlyArray<{
  sector: SpatialSector;
  short: string;
  label: string;
  width: string;
}> = [
  { sector: 'LEFT', short: 'L', label: 'L · 0–35%', width: 'w-[35%]' },
  { sector: 'CENTER', short: 'C', label: 'C · 35–65%', width: 'w-[30%]' },
  { sector: 'RIGHT', short: 'R', label: 'R · 65–100%', width: 'w-[35%]' },
];

/**
 * Glass pill from the design. A faint dark base under the design's 6% white keeps the
 * #EDEDED text legible when the pill sits on a bright camera image (identical on the dark screen).
 */
const PILL =
  'rounded-full border border-[rgba(255,255,255,.16)] bg-[linear-gradient(rgba(255,255,255,.06),rgba(255,255,255,.06)),linear-gradient(rgba(14,14,14,.5),rgba(14,14,14,.5))] px-[11px] py-[6px] font-mono text-[11px] leading-[1.3] tracking-[1.5px] text-screen-text backdrop-blur-[8px]';

const MONO_SUB = 'font-mono text-[11px] tracking-[1.5px] text-screen-muted';
const DOT_TITLE = 'font-dot font-black tracking-[2px] text-screen-text';

/** Floating dark disc + soft ground shadow used by every centred screen state. */
function FloatingDisc({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="dv-disc-dk dv-float flex size-24 items-center justify-center rounded-full">
        {children}
      </div>
      <div
        aria-hidden="true"
        className="dv-shadow -mt-1 h-2.5 w-16 rounded-[50%] bg-[radial-gradient(rgba(0,0,0,.9),transparent_70%)]"
      />
    </>
  );
}

function CameraGlyph() {
  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#EDEDED"
      strokeWidth="1.4"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function ShieldGlyph() {
  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#EDEDED"
      strokeWidth="1.4"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

/**
 * Live rear-camera feed on the design's dark dot screen, with zone columns, HUD overlay and the
 * Parda privacy curtain. The stage takes the camera's intrinsic aspect ratio and is letterboxed
 * into the screen, so the video (object-fill) is never cropped or stretched and HUD boxes,
 * normalized to the full frame, land exactly on their objects, including 3:4 portrait streams.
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
  fps,
  frameMs,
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

  const errorReason = initError ? ERROR_REASON[initError] : null;
  const showStarting = !errorReason && (initializing || !cameraActive);
  const areaStyle = { '--dv-cam-aspect': String(aspect) } as CSSProperties;

  const camState = errorReason
    ? 'NO SIGNAL'
    : curtainEnabled
      ? 'CURTAINED'
      : showStarting
        ? 'STARTING'
        : 'LIVE';
  const camDot = camState === 'LIVE' || camState === 'NO SIGNAL' ? 'bg-red' : 'bg-screen-muted';
  const camBlink = camState === 'LIVE' || camState === 'STARTING';

  const fpsText = `${(fps ?? 0).toFixed(1).padStart(4, '0')} FPS`;
  const msText = `${Math.round(frameMs ?? 0)} MS`;

  return (
    <section aria-label="Camera view" className="dv-card relative rounded-[34px] p-[10px]">
      {/* Screen: the camera's own aspect (portrait on phones), capped to the viewport height. */}
      <div
        ref={areaRef}
        style={areaStyle}
        className={`dv-screen dv-t relative isolate flex aspect-[var(--dv-cam-aspect)] max-h-[62dvh] w-full items-center justify-center overflow-hidden rounded-[26px] text-screen-text lg:max-h-[calc(100dvh-220px)] ${
          emergency
            ? 'shadow-[0_0_0_2px_#D71921,0_0_60px_rgba(215,25,33,.45)]'
            : 'shadow-[inset_0_2px_10px_rgba(0,0,0,.6)]'
        }`}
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

          {/* Zones: above the video, below the HUD canvas. */}
          {!curtainEnabled && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex">
              {ZONES.map(({ sector, short, label, width }, i) => {
                const hazard = emergency && sector === 'CENTER';
                const lit = zones[sector];
                const zoneBg = hazard
                  ? 'bg-[rgba(215,25,33,.28)]'
                  : lit
                    ? 'bg-[rgba(255,255,255,.08)]'
                    : 'bg-transparent';
                const chip = hazard
                  ? 'border-red bg-red-strong text-white'
                  : lit
                    ? 'border-screen-text bg-screen-text text-ink'
                    : 'border-[rgba(255,255,255,.16)] bg-[linear-gradient(rgba(255,255,255,.06),rgba(255,255,255,.06)),linear-gradient(rgba(14,14,14,.5),rgba(14,14,14,.5))] text-screen-text';
                return (
                  <div
                    key={sector}
                    className={`dv-t relative box-border h-full ${width} ${zoneBg} ${
                      i < 2 ? 'border-r-[1.5px] border-dashed border-r-[rgba(255,255,255,.22)]' : ''
                    }`}
                  >
                    <div
                      className={`dv-t absolute top-4 left-2.5 rounded-full border px-[11px] py-[6px] font-mono text-[11px] leading-[1.3] tracking-[1.5px] whitespace-nowrap backdrop-blur-[8px] sm:left-3.5 ${chip}`}
                    >
                      <span className="sm:hidden">{short}</span>
                      <span className="hidden sm:inline">{label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!curtainEnabled && children}
        </div>

        {/* Inset screen shadow drawn above the video. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_2px_10px_rgba(0,0,0,.6)]"
        />

        {/* Bottom corner brackets. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-3.5">
          <div className="absolute bottom-0 left-0 size-[22px] rounded-bl-[10px] border-b-[1.5px] border-l-[1.5px] border-[rgba(255,255,255,.45)]" />
          <div className="absolute right-0 bottom-0 size-[22px] rounded-br-[10px] border-r-[1.5px] border-b-[1.5px] border-[rgba(255,255,255,.45)]" />
        </div>

        {showStarting && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-4 text-center">
            <div aria-hidden="true" className="dv-skeleton absolute inset-0" />
            <div role="status" className="relative flex flex-col items-center gap-3.5">
              <FloatingDisc>
                <span
                  aria-hidden="true"
                  className="dv-spinner size-8! border-[3px]! border-[rgba(237,237,237,.2)]! border-t-screen-text!"
                />
              </FloatingDisc>
              <p className={`${DOT_TITLE} text-[26px] leading-none`}>
                {initializing ? 'STARTING SENSORS' : 'STARTING CAMERA'}
              </p>
              <p className={MONO_SUB}>
                {initializing ? 'LOADING ON-DEVICE MODEL' : 'WAITING FOR THE CAMERA STREAM'}
              </p>
            </div>
          </div>
        )}

        {errorReason && (
          <div className="dv-screen absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-4 text-center">
            <FloatingDisc>
              <CameraGlyph />
            </FloatingDisc>
            <p className={`${DOT_TITLE} text-[26px] leading-none`}>CAMERA OFFLINE</p>
            <p className={MONO_SUB}>{errorReason}</p>
            <button
              type="button"
              onClick={onRetryCamera}
              className="dv-disc dv-t mt-1 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border-0 px-6 font-mono text-[12px] tracking-[1.5px] text-ink hover:-translate-y-px focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-screen-text active:translate-y-0"
            >
              RETRY
            </button>
          </div>
        )}

        {/* Parda curtain: fades in/out (320ms; reduced motion handled globally). Stays mounted
            so it can also fade out. */}
        <div
          data-testid={curtainEnabled ? 'privacy-curtain' : undefined}
          aria-hidden={!curtainEnabled}
          className={`dv-stripes absolute inset-0 z-10 flex flex-col items-center justify-center gap-3.5 p-4 text-center transition-[opacity,visibility] duration-[320ms] ease-dv ${
            curtainEnabled ? 'visible opacity-100' : 'pointer-events-none invisible opacity-0'
          }`}
        >
          <FloatingDisc>
            <ShieldGlyph />
          </FloatingDisc>
          <p className={`${DOT_TITLE} text-[30px] leading-none`}>PARDA ON</p>
          <p className={MONO_SUB}>CAMERA CURTAINED · NOTHING IS SEEN</p>
        </div>

        {/* Telemetry pills, bottom-left. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-4 left-11 z-20 flex gap-2"
        >
          <span className={PILL}>{fpsText}</span>
          <span className={`${PILL} hidden sm:inline`}>{msText}</span>
        </div>

        {/* Camera state pill, bottom-right. */}
        <div
          className={`${PILL} pointer-events-none absolute right-11 bottom-4 z-20 flex items-center gap-2`}
        >
          <span
            aria-hidden="true"
            className={`size-[7px] rounded-full ${camDot} ${camBlink ? 'dv-blink' : ''}`}
          />
          {camState}
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {curtainEnabled ? 'Camera hidden' : 'Camera visible'}
      </p>
    </section>
  );
}
