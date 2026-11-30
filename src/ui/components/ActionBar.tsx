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
  'flex min-w-[64px] flex-none cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[20px] border-0 bg-transparent px-1 py-0.5';
const SIDE_LABEL = 'font-mono text-[11px] leading-none tracking-[1.5px] text-ink';

/**
 * Mobile-only raised pill bar: Tests · Ask · Parda, all within thumb reach and above the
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
  const listening = mic.listening && !unavailable;

  let askLabel = 'ASK';
  if (unavailable) askLabel = 'TYPE BELOW';
  else if (listening) askLabel = 'LISTENING…';
  else if (speaking) askLabel = 'TAP TO INTERRUPT';

  return (
    <nav
      aria-label="Quick actions"
      className="fixed inset-x-0 bottom-0 z-30 px-4 pt-2 pb-[calc(12px+var(--dv-safe-bottom))] lg:hidden"
    >
      <div className="dv-card mx-auto flex max-w-[560px] items-center gap-2 rounded-full py-2 pr-3 pl-3">
        <button type="button" onClick={onOpenTests} className={SIDE_BTN}>
          <span
            aria-hidden="true"
            className="dv-disc dv-t text-ink flex size-[52px] items-center justify-center rounded-full"
          >
            <SparklesIcon size={20} />
          </span>
          <span className={SIDE_LABEL}>TESTS</span>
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
          className={`dv-t flex min-h-[72px] min-w-0 flex-1 items-center justify-center gap-2.5 rounded-full border-0 px-4 font-mono text-[13px] font-bold tracking-[2px] ${
            unavailable
              ? 'dv-recess text-ink cursor-not-allowed'
              : `dv-disc-dk cursor-pointer ${listening ? 'dv-pulse' : ''}`
          }`}
        >
          {listening ? (
            <span aria-hidden="true" className="dv-wave">
              <span />
              <span />
              <span />
              <span />
              <span />
            </span>
          ) : (
            <MicIcon size={22} />
          )}
          <span className="truncate">{askLabel}</span>
        </button>

        <button
          type="button"
          aria-pressed={curtainEnabled}
          onClick={onToggleCurtain}
          className={SIDE_BTN}
        >
          <span
            aria-hidden="true"
            className={`${curtainEnabled ? 'dv-disc-dk' : 'dv-disc text-ink'} dv-t flex size-[52px] items-center justify-center rounded-full`}
          >
            {curtainEnabled ? <ShieldLockIcon size={20} /> : <ShieldIcon size={20} />}
          </span>
          <span className={SIDE_LABEL}>{curtainEnabled ? 'PARDA ON' : 'PARDA'}</span>
        </button>
      </div>
    </nav>
  );
}
