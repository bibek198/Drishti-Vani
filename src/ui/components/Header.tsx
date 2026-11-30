import type { SpeechMode } from '../../engine/runtime';
import { EyeIcon, ShieldIcon, ShieldLockIcon } from './icons';

interface HeaderProps {
  curtainEnabled: boolean;
  onToggleCurtain: () => void;
  speechEngine: SpeechMode;
  webSpeechSupported: boolean;
  microphoneActive: boolean;
  onSpeechEngineChange: (mode: SpeechMode) => void;
}

const SEGMENT_BASE =
  'flex h-full items-center gap-1.5 rounded-[9px] px-2.5 text-[13px] font-semibold whitespace-nowrap sm:px-3 sm:text-sm';
const SEGMENT_ACTIVE =
  'bg-glass-hover text-text shadow-[0_1px_2px_rgb(0_0_0/0.45),inset_0_0_0_1px_rgb(255_255_255/0.08)]';
const SEGMENT_IDLE = 'text-muted';

/**
 * Top utility header (UI brief §3.1), macOS-style: app mark + wordmark, a segmented
 * control for the speech-input engine and an iOS-style switch for the privacy curtain.
 */
export function Header({
  curtainEnabled,
  onToggleCurtain,
  speechEngine,
  webSpeechSupported,
  microphoneActive,
  onSpeechEngineChange,
}: HeaderProps) {
  const isWispr = speechEngine === 'WISPR_FLOW_DESKTOP';
  const modeDescription = isWispr
    ? 'Wispr Flow desktop dictation'
    : `browser Web Speech in Hindi, microphone ${microphoneActive ? 'on' : 'off'}`;

  return (
    <header
      role="banner"
      className="flex h-16 shrink-0 items-center justify-between gap-2 px-3 lg:px-0"
    >
      {/* Identity */}
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className="bg-primary-soft text-primary flex size-8 shrink-0 items-center justify-center rounded-[10px] shadow-[inset_0_0_0_1px_rgb(250_204_21/0.22)] sm:size-9"
          aria-hidden="true"
        >
          <EyeIcon size={19} />
        </span>
        <div className="min-w-0 leading-tight">
          <h1 className="text-text truncate text-[17px] font-semibold tracking-[-0.01em] sm:text-lg">
            Drishti-Vani
          </h1>
          <p className="text-muted hidden truncate text-xs min-[440px]:block">
            Silent visual co-pilot
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        {/* Speech input: one toggle button rendered as a macOS segmented control. */}
        <button
          type="button"
          onClick={() => {
            onSpeechEngineChange(isWispr ? 'WEB_SPEECH_MOBILE' : 'WISPR_FLOW_DESKTOP');
          }}
          disabled={isWispr && !webSpeechSupported}
          aria-label={`Wispr Web Speech. Speech input is ${modeDescription}; activate to switch.`}
          className="dv-focus bg-glass border-hairline flex h-12 items-stretch rounded-xl border p-[3px] disabled:cursor-not-allowed"
        >
          <span className={`${SEGMENT_BASE} ${isWispr ? SEGMENT_ACTIVE : SEGMENT_IDLE}`}>
            Wispr
          </span>
          {/* Real space so the visible text reads "Wispr Web…" (WCAG 2.5.3 label-in-name). */}{' '}
          <span className={`${SEGMENT_BASE} ${isWispr ? SEGMENT_IDLE : SEGMENT_ACTIVE}`}>
            {!isWispr && (
              <span
                className={`inline-block size-1.5 shrink-0 rounded-full ${
                  microphoneActive ? 'bg-sentinel shadow-[0_0_6px_rgb(16_185_129/0.8)]' : 'bg-muted'
                }`}
                aria-hidden="true"
              />
            )}
            <span>
              Web<span className="hidden sm:inline"> Speech</span>
            </span>
          </span>
        </button>

        {/* Privacy curtain: iOS-style switch. */}
        <button
          id="curtain-toggle-btn"
          type="button"
          role="switch"
          aria-checked={curtainEnabled}
          aria-label="Parda: toggle camera privacy curtain"
          onClick={onToggleCurtain}
          className="dv-focus flex h-12 items-center gap-2 rounded-xl px-1"
        >
          <span
            className={`flex items-center gap-1 text-sm font-semibold ${
              curtainEnabled ? 'text-primary' : 'text-text'
            }`}
          >
            {curtainEnabled ? (
              <ShieldLockIcon size={16} className="hidden sm:block" />
            ) : (
              <ShieldIcon size={16} className="hidden sm:block" />
            )}
            Parda
          </span>
          <span
            className={`relative inline-flex h-[28px] w-12 shrink-0 items-center rounded-full border motion-safe:transition-colors motion-safe:duration-200 ${
              curtainEnabled ? 'bg-primary border-primary' : 'bg-glass-hover border-hairline-strong'
            }`}
            aria-hidden="true"
          >
            <span
              className={`absolute top-[2px] left-[2px] size-[22px] rounded-full shadow-[0_1px_3px_rgb(0_0_0/0.5),0_0_0_0.5px_rgb(0_0_0/0.2)] motion-safe:transition-transform motion-safe:duration-200 ${
                curtainEnabled ? 'bg-surface translate-x-5' : 'bg-white translate-x-0'
              }`}
            />
          </span>
        </button>
      </div>
    </header>
  );
}
