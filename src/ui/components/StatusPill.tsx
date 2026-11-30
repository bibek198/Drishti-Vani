import type { SystemState } from '../../contracts';
import type { InitErrorCode } from '../state/appState';

interface StatusPillProps {
  systemState: SystemState;
  pendingTranscript: string | null;
  initError: InitErrorCode | null;
  audioUnlocked: boolean;
}

const INIT_ERROR_TEXT: Record<InitErrorCode, string> = {
  PERMISSION_DENIED: 'CAMERA PERMISSION DENIED • CHECK BROWSER SETTINGS',
  NO_CAMERA: 'NO CAMERA FOUND ON THIS DEVICE',
  INSECURE_CONTEXT: 'CAMERA NEEDS HTTPS • OPEN VIA HTTPS OR LOCALHOST',
  MODEL_LOAD_FAILED: 'VISION MODEL FAILED TO LOAD • CHECK CONNECTION',
  UNKNOWN: 'CAMERA ERROR • RELOAD TO RETRY',
};

const STYLE: Record<SystemState, string> = {
  STATE_INITIALIZING: 'border-border bg-surface-alt text-primary',
  STATE_SILENT_IDLE: 'border-sentinel bg-sentinel/15 text-text',
  STATE_PROCESSING:
    'border-primary bg-surface text-primary shadow-[0_0_18px_rgba(250,204,21,0.45)]',
  STATE_SPEAKING: 'border-speaking bg-speaking/20 text-text',
  STATE_EMERGENCY: 'border-emergency bg-emergency-strong text-text animate-dv-flash',
  STATE_CURTAIN: 'border-border bg-border text-primary',
};

function truncate(text: string, max = 48): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function Equalizer() {
  return (
    <span className="dv-eq" aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

/** Persistent 5-state banner (UI brief §4), backed by a polite live region. */
export function StatusPill({
  systemState,
  pendingTranscript,
  initError,
  audioUnlocked,
}: StatusPillProps) {
  let content: React.ReactNode;
  let style = STYLE[systemState];

  if (systemState === 'STATE_INITIALIZING' && initError) {
    style = 'border-emergency bg-surface-alt text-text';
    content = <span>⚠️ {INIT_ERROR_TEXT[initError]}</span>;
  } else {
    switch (systemState) {
      case 'STATE_INITIALIZING':
        content = (
          <>
            <span className="dv-spinner" aria-hidden="true" />
            <span>INITIALIZING SENSORS &amp; MODELS...</span>
          </>
        );
        break;
      case 'STATE_SILENT_IDLE':
        content = (
          <>
            <span className="bg-sentinel inline-block size-3 rounded-full" aria-hidden="true" />
            <span>CAMERA ACTIVE • SILENT WATCHING</span>
          </>
        );
        break;
      case 'STATE_PROCESSING':
        content = <span>LISTENING: “{truncate(pendingTranscript ?? '')}”…</span>;
        break;
      case 'STATE_SPEAKING':
        content = (
          <>
            <Equalizer />
            <span>🔊 SPEAKING ANSWER...</span>
          </>
        );
        break;
      case 'STATE_EMERGENCY':
        content = <span>⚠️ DANGER: VEHICLE LOOMING AHEAD!</span>;
        break;
      case 'STATE_CURTAIN':
        content = <span>🛡️ PRIVACY CURTAIN ACTIVE • MIC LISTENING</span>;
        break;
    }
  }

  const showUnlockHint = !audioUnlocked && systemState !== 'STATE_INITIALIZING';

  return (
    <section aria-live="polite" aria-atomic="true" className="shrink-0 px-3 pt-3">
      <div
        id="status-pill"
        role="status"
        data-state={systemState}
        className={`flex min-h-[52px] w-full items-center justify-center gap-3 rounded-xl border-2 px-4 py-3 text-center text-xl leading-tight font-extrabold tracking-wide ${style}`}
      >
        {content}
      </div>
      {systemState === 'STATE_SPEAKING' && (
        <p className="text-muted mt-1 text-center font-mono text-xs">
          [Speak anytime to interrupt]
        </p>
      )}
      {showUnlockHint && (
        <p className="text-primary mt-1 text-center text-base font-bold">
          Tap anywhere or press any key to enable voice
        </p>
      )}
    </section>
  );
}
