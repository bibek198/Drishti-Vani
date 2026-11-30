import type { SpeechMode } from '../../engine/runtime';
import { LogoMark, Wordmark } from './Logo';
import { CheckIcon, SettingsIcon, ShieldIcon, ShieldLockIcon } from './icons';

interface HeaderProps {
  curtainEnabled: boolean;
  onToggleCurtain: () => void;
  onOpenSettings: () => void;
  speechEngine: SpeechMode;
  webSpeechSupported: boolean;
  microphoneActive: boolean;
  onSpeechEngineChange: (mode: SpeechMode) => void;
}

/** Exact visible text of the speech-input control (segments joined by one space). */
const SPEECH_VISIBLE_LABEL = 'Wispr Flow Web Speech';

const SEGMENT =
  'flex h-full min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[9px] px-3 text-[15px] font-semibold whitespace-nowrap motion-safe:transition-colors motion-safe:duration-[var(--dv-dur)] lg:flex-none lg:px-3.5 lg:text-base';
const SEGMENT_ON = 'bg-accent text-on-accent shadow-e1';
const SEGMENT_OFF = 'text-fg-secondary';

/**
 * Sticky app header.
 * Phones (<1024px): two tiers — identity + Settings, then speech input + Parda.
 * Desktop: one row — identity left; speech input, Parda and Settings right.
 * The Parda switch and the speech-input control are each rendered ONCE and re-flowed with
 * CSS order, so ids and test selectors stay unique.
 */
export function Header({
  curtainEnabled,
  onToggleCurtain,
  onOpenSettings,
  speechEngine,
  webSpeechSupported,
  microphoneActive,
  onSpeechEngineChange,
}: HeaderProps) {
  const isWispr = speechEngine === 'WISPR_FLOW_DESKTOP';
  const switchBlocked = isWispr && !webSpeechSupported;
  const modeDescription = isWispr
    ? 'Wispr Flow desktop dictation'
    : `browser Web Speech, microphone ${microphoneActive ? 'on' : 'off'}`;
  const speechLabel = switchBlocked
    ? `${SPEECH_VISIBLE_LABEL}. Speech input is ${modeDescription}; Web Speech is not supported in this browser.`
    : `${SPEECH_VISIBLE_LABEL}. Speech input is ${modeDescription}; activate to switch.`;

  return (
    <header className="bg-bg/90 border-line sticky top-0 z-40 border-b pt-[var(--dv-safe-top)] backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 lg:h-[72px] lg:flex-nowrap lg:gap-x-4 lg:px-6 lg:py-0">
        {/* Identity */}
        <div className="order-1 flex min-w-0 flex-1 items-center gap-3">
          <LogoMark size={36} />
          <h1 className="m-0 min-w-0">
            <span className="flex lg:hidden">
              <Wordmark compact />
            </span>
            <span className="hidden lg:flex">
              <Wordmark />
            </span>
          </h1>
        </div>

        {/* Settings (tier 1 on phones, far right on desktop) */}
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Settings"
          aria-haspopup="dialog"
          className="bg-surface-2 border-line text-fg hover:bg-surface-3 order-2 flex size-12 shrink-0 items-center justify-center gap-2 rounded-full border motion-safe:transition-colors lg:order-5 lg:w-auto lg:px-4"
        >
          <SettingsIcon size={22} />
          <span className="hidden text-base font-semibold lg:inline">Settings</span>
        </button>

        {/* Line break between the two phone tiers */}
        <div className="order-3 h-0 basis-full lg:hidden" aria-hidden="true" />

        {/* Speech input: ONE button drawn as a two-segment control. */}
        <button
          type="button"
          onClick={() => {
            onSpeechEngineChange(isWispr ? 'WEB_SPEECH_MOBILE' : 'WISPR_FLOW_DESKTOP');
          }}
          disabled={switchBlocked}
          aria-label={speechLabel}
          className="bg-surface-2 border-line order-4 flex h-12 min-w-0 flex-1 items-stretch rounded-xl border p-1 disabled:cursor-not-allowed lg:order-3 lg:flex-none"
        >
          <span className={`${SEGMENT} ${isWispr ? SEGMENT_ON : SEGMENT_OFF}`}>
            {isWispr && <CheckIcon size={16} className="hidden shrink-0 sm:block" />}
            <span>Wispr Flow</span>
          </span>{' '}
          <span className={`${SEGMENT} ${isWispr ? SEGMENT_OFF : SEGMENT_ON}`}>
            {!isWispr && <CheckIcon size={16} className="hidden shrink-0 sm:block" />}
            <span>Web Speech</span>
          </span>
        </button>

        {/* Parda privacy curtain — the trust feature. Exactly one in the DOM. */}
        <button
          id="curtain-toggle-btn"
          type="button"
          role="switch"
          aria-checked={curtainEnabled}
          aria-label={`Parda privacy curtain: camera ${curtainEnabled ? 'hidden' : 'visible'}`}
          onClick={onToggleCurtain}
          className={`order-5 flex h-12 shrink-0 items-center gap-2 rounded-xl border px-2.5 motion-safe:transition-colors motion-safe:duration-[var(--dv-dur)] lg:order-4 lg:h-14 lg:gap-3 lg:px-3 ${
            curtainEnabled
              ? 'bg-accent-soft border-accent-border'
              : 'bg-surface-1 border-line hover:bg-surface-2'
          }`}
        >
          {curtainEnabled ? (
            <ShieldLockIcon
              size={22}
              className="text-accent-text hidden shrink-0 min-[400px]:block"
            />
          ) : (
            <ShieldIcon size={22} className="text-fg-secondary hidden shrink-0 min-[400px]:block" />
          )}
          <span className="flex flex-col items-start leading-tight">
            <span className="text-fg text-base font-bold">Parda</span>{' '}
            <span
              className={`text-sm font-semibold whitespace-nowrap ${
                curtainEnabled ? 'text-accent-text' : 'text-fg-secondary'
              }`}
            >
              {curtainEnabled ? 'On' : 'Off'}
              <span className="hidden lg:inline">
                {curtainEnabled ? ' · Camera hidden' : ' · Camera visible'}
              </span>
            </span>
          </span>
          <span
            aria-hidden="true"
            className={`relative inline-flex h-8 w-[52px] shrink-0 items-center rounded-full border-2 motion-safe:transition-colors motion-safe:duration-[var(--dv-dur)] ${
              curtainEnabled ? 'bg-accent border-accent' : 'bg-surface-3 border-line-strong'
            }`}
          >
            <span
              className={`absolute top-1/2 left-[2px] size-6 -translate-y-1/2 rounded-full shadow-e1 motion-safe:transition-transform motion-safe:duration-[var(--dv-dur)] motion-safe:ease-dv ${
                curtainEnabled ? 'bg-on-accent translate-x-5' : 'bg-fg-secondary translate-x-0'
              }`}
            />
          </span>
        </button>
      </div>
    </header>
  );
}
