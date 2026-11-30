import type { MicStatus } from '../../contracts';
import type { SpeechMode } from '../../engine/runtime';
import { MicIcon, ShieldIcon, ShieldLockIcon, SparklesIcon } from './icons';

export interface ActionBarProps {
  speechEngine: SpeechMode;
  mic: MicStatus;
  handsFree: boolean;
  webSpeechSupported: boolean;
  /** True while a reply is being spoken (Ask then interrupts). */
  speaking: boolean;
  onAsk: () => void;
  curtainEnabled: boolean;
  onToggleCurtain: () => void;
  onOpenTests: () => void;
}

const SIDE_BTN =
  'flex min-h-12 min-w-[72px] flex-col items-center justify-center gap-1 rounded-lg border px-3 py-1.5 text-[16px] font-semibold transition-colors duration-150 hover:border-line-strong';
const SIDE_IDLE = 'bg-surface-2 border-line text-fg';

/**
 * Mobile-only sticky bottom bar: Tests · Ask · Parda, all within thumb reach and above the
 * home indicator. The header owns the canonical curtain switch; this is a quick toggle.
 */
export function ActionBar({
  mic,
  webSpeechSupported,
  speaking,
  onAsk,
  curtainEnabled,
  onToggleCurtain,
  onOpenTests,
}: ActionBarProps) {
  const unavailable = !webSpeechSupported;
  const listening = mic.listening;

  let askLabel = 'Ask';
  if (unavailable) askLabel = 'Type below';
  else if (listening) askLabel = 'Listening…';
  else if (speaking) askLabel = 'Tap to interrupt';

  return (
    <nav
      aria-label="Quick actions"
      className="dv-sheet fixed inset-x-0 bottom-0 z-30 rounded-none border-x-0 border-b-0 px-4 pt-3 pb-[calc(12px+var(--dv-safe-bottom))] lg:hidden"
    >
      <div className="mx-auto flex max-w-[560px] items-center gap-3">
        <button type="button" onClick={onOpenTests} className={`${SIDE_BTN} ${SIDE_IDLE}`}>
          <SparklesIcon size={20} />
          <span className="leading-none">Tests</span>
        </button>

        <button
          type="button"
          aria-disabled={unavailable || undefined}
          aria-label={
            unavailable ? 'Ask by voice is unavailable in this browser — type below' : undefined
          }
          onClick={() => {
            if (unavailable) return;
            onAsk();
          }}
          className={`flex min-h-16 flex-1 items-center justify-center gap-2.5 rounded-pill px-5 text-[18px] font-bold transition-colors duration-150 ${
            unavailable
              ? 'bg-surface-2 text-fg-secondary border-line border'
              : 'bg-accent text-on-accent shadow-e2'
          } ${listening && !unavailable ? 'dv-pulse' : ''}`}
        >
          {listening && !unavailable ? (
            <span aria-hidden="true" className="dv-wave">
              <span />
              <span />
              <span />
              <span />
              <span />
            </span>
          ) : (
            <MicIcon size={24} />
          )}
          <span>{askLabel}</span>
        </button>

        <button
          type="button"
          aria-pressed={curtainEnabled}
          onClick={onToggleCurtain}
          className={`${SIDE_BTN} ${
            curtainEnabled ? 'bg-success-soft text-success-text border-success-text/40' : SIDE_IDLE
          }`}
        >
          {curtainEnabled ? <ShieldLockIcon size={20} /> : <ShieldIcon size={20} />}
          <span className="leading-none">{curtainEnabled ? 'Parda on' : 'Parda'}</span>
        </button>
      </div>
    </nav>
  );
}
