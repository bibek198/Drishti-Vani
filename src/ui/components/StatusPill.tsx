import type { CSSProperties, ReactNode } from 'react';
import type { SystemState } from '../../contracts';
import type { InitErrorCode } from '../state/appState';
import { AlertIcon, MicIcon, ShieldLockIcon, VolumeIcon } from './icons';

interface StatusPillProps {
  systemState: SystemState;
  pendingTranscript: string | null;
  initError: InitErrorCode | null;
  audioUnlocked: boolean;
}

const INIT_ERROR_TEXT: Record<InitErrorCode, string> = {
  PERMISSION_DENIED: 'Camera permission denied · Check browser settings',
  NO_CAMERA: 'No camera found on this device',
  INSECURE_CONTEXT: 'Camera needs HTTPS · Open via HTTPS or localhost',
  MODEL_LOAD_FAILED: 'Vision model failed to load · Check connection',
  UNKNOWN: 'Camera error · Reload to retry',
};

/** Matches --shadow-float; repeated here because the glow is set inline per state. */
const FLOAT_SHADOW = '0 1px 0 0 rgb(255 255 255 / 0.06) inset, 0 20px 48px -16px rgb(0 0 0 / 0.75)';

type Look = 'init' | 'idle' | 'processing' | 'speaking' | 'emergency' | 'curtain' | 'error';

/** State colour → outer glow + hairline tint (inline so it wins over the .dv-float base). */
const GLOW: Record<Look, { glow: string; border: string }> = {
  init: { glow: 'rgb(250 204 21 / 0.28)', border: 'rgb(255 255 255 / 0.16)' },
  idle: { glow: 'rgb(16 185 129 / 0.45)', border: 'rgb(16 185 129 / 0.35)' },
  processing: { glow: 'rgb(250 204 21 / 0.5)', border: 'rgb(250 204 21 / 0.4)' },
  speaking: { glow: 'rgb(6 182 212 / 0.5)', border: 'rgb(6 182 212 / 0.4)' },
  emergency: { glow: 'rgb(239 68 68 / 0.75)', border: 'rgb(254 202 202 / 0.5)' },
  curtain: { glow: 'rgb(250 204 21 / 0.22)', border: 'rgb(250 204 21 / 0.3)' },
  error: { glow: 'rgb(239 68 68 / 0.45)', border: 'rgb(239 68 68 / 0.55)' },
};

const LOOK_BY_STATE: Record<SystemState, Look> = {
  STATE_INITIALIZING: 'init',
  STATE_SILENT_IDLE: 'idle',
  STATE_PROCESSING: 'processing',
  STATE_SPEAKING: 'speaking',
  STATE_EMERGENCY: 'emergency',
  STATE_CURTAIN: 'curtain',
};

function Waveform({ fast, className }: { fast?: boolean; className: string }) {
  return (
    <span
      className={`dv-wave ${fast ? 'dv-wave-fast' : ''} shrink-0 ${className}`}
      aria-hidden="true"
    >
      <span />
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

/** Label text: sentence case, semibold, ≥ 20px (AAA 7:1 on the dark float surface). */
function Label({ children }: { children: ReactNode }) {
  return <span className="text-xl leading-snug font-semibold tracking-[-0.01em]">{children}</span>;
}

/**
 * Persistent status banner (UI brief §4), Wispr Flow style: a floating dark pill with a
 * live indicator and a soft glow in the state colour, backed by a polite live region.
 */
export function StatusPill({
  systemState,
  pendingTranscript,
  initError,
  audioUnlocked,
}: StatusPillProps) {
  const hasError = systemState === 'STATE_INITIALIZING' && initError !== null;
  const look: Look = hasError ? 'error' : LOOK_BY_STATE[systemState];
  const isEmergency = look === 'emergency';

  let indicator: ReactNode;
  let label: ReactNode;

  if (hasError) {
    indicator = <AlertIcon size={22} className="text-emergency-soft shrink-0" />;
    label = <Label>{INIT_ERROR_TEXT[initError]}</Label>;
  } else {
    switch (systemState) {
      case 'STATE_INITIALIZING':
        indicator = <span className="dv-spinner shrink-0" aria-hidden="true" />;
        label = <Label>Initializing sensors &amp; models…</Label>;
        break;
      case 'STATE_SILENT_IDLE':
        indicator = (
          <span
            className="bg-sentinel dv-breathe inline-block size-3 shrink-0 rounded-full"
            aria-hidden="true"
          />
        );
        label = <Label>Camera active · Silent watching</Label>;
        break;
      case 'STATE_PROCESSING': {
        const transcript = pendingTranscript?.trim() ?? '';
        indicator = <Waveform fast className="text-primary" />;
        label = (
          <span className="flex min-w-0 flex-col">
            <Label>Listening…</Label>
            {transcript !== '' && (
              <span className="text-text truncate text-base leading-snug">“{transcript}”</span>
            )}
          </span>
        );
        break;
      }
      case 'STATE_SPEAKING':
        indicator = <Waveform className="text-speaking" />;
        label = <Label>Speaking answer…</Label>;
        break;
      case 'STATE_EMERGENCY':
        indicator = <AlertIcon size={26} strokeWidth={2.25} className="shrink-0 text-white" />;
        // White on #DC2626/#B91C1C is only AAA as large bold text: 24px bold.
        label = (
          <span className="text-2xl leading-snug font-bold tracking-[-0.01em]">
            Danger: vehicle looming ahead!
          </span>
        );
        break;
      case 'STATE_CURTAIN':
        indicator = <ShieldLockIcon size={22} className="text-primary shrink-0" />;
        label = <Label>Privacy curtain on · Mic listening</Label>;
        break;
    }
  }

  const { glow, border } = GLOW[look];
  const pillStyle: CSSProperties = {
    borderColor: border,
    boxShadow: `${FLOAT_SHADOW}, 0 0 32px -8px ${glow}`,
  };
  const surface = isEmergency
    ? 'bg-emergency-strong animate-dv-flash border text-white'
    : 'dv-float text-text';

  const showUnlockHint = !audioUnlocked && systemState !== 'STATE_INITIALIZING';

  return (
    <section aria-live="polite" aria-atomic="true" className="shrink-0 px-3 pt-3 lg:px-0 lg:pt-0">
      <div
        id="status-pill"
        role="status"
        data-state={systemState}
        style={pillStyle}
        className={`flex min-h-[60px] w-full items-center justify-center gap-3.5 rounded-[24px] px-5 py-3 text-left ${surface}`}
      >
        {indicator}
        {label}
      </div>
      {systemState === 'STATE_SPEAKING' && (
        <p className="text-muted mt-2 flex items-center justify-center gap-1.5 text-sm">
          <MicIcon size={14} />
          Speak anytime to interrupt
        </p>
      )}
      {showUnlockHint && (
        <p className="text-primary mt-2 flex items-center justify-center gap-1.5 text-sm font-medium">
          <VolumeIcon size={14} />
          Tap anywhere or press any key to enable voice
        </p>
      )}
    </section>
  );
}
