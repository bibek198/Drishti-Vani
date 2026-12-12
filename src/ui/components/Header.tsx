import type { SpeechMode } from '../../engine/runtime';
import { SettingsIcon } from './icons';

interface HeaderProps {
  curtainEnabled: boolean;
  onToggleCurtain: () => void;
  onOpenSettings: () => void;
  speechEngine: SpeechMode;
  /** The Wispr Flow dictation field has focus, so dictation will reach the app. */
  microphoneActive: boolean;
}

/** Exact visible text of the Parda switch. */
const PARDA_VISIBLE_LABEL = 'PARDA';

/**
 * Retro pill header: floating eye disc + dot-matrix wordmark on the left; status chip,
 * a fixed VOICE · WISPR FLOW label (Wispr Flow is the only voice input), PARDA switch and
 * Settings disc on the right. Phones: a rounded card, identity + Settings on top, the controls
 * wrapping beneath. The Parda switch is rendered ONCE (unique id / selector).
 */
export function Header({
  curtainEnabled,
  onToggleCurtain,
  onOpenSettings,
  speechEngine,
  microphoneActive,
}: HeaderProps) {
  const how = speechEngine === 'WISPR_FLOW_MOBILE' ? 'BUBBLE' : 'HOTKEY';
  const statusText = microphoneActive ? `WISPR · READY (${how})` : 'WISPR · PRESS ASK';
  const statusDot = microphoneActive ? 'bg-ok' : 'bg-ink';

  return (
    <header className="dv-card flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[28px] py-3.5 pr-3.5 pl-4 lg:gap-x-2.5 lg:rounded-full">
      {/* Identity */}
      <div className="order-1 flex min-w-0 flex-1 items-center gap-3.5 lg:mr-auto lg:flex-none">
        <div
          aria-hidden="true"
          className="dv-disc dv-float flex size-[52px] shrink-0 items-center justify-center rounded-full text-ink"
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            focusable="false"
          >
            <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" />
            <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
          </svg>
        </div>
        <div className="flex min-w-0 flex-col gap-[3px]">
          <h1 className="font-dot m-0 text-[28px] leading-none font-black tracking-[1px] text-ink min-[400px]:text-[32px]">
            DRISHTI·VANI
          </h1>
          <p className="m-0 font-mono text-[11px] tracking-[2px] text-ink-2">
            SILENT VISUAL CO-PILOT
          </p>
        </div>
      </div>

      {/* Settings disc: top row on phones, far right on desktop. */}
      <button
        type="button"
        onClick={onOpenSettings}
        aria-label="Settings"
        aria-haspopup="dialog"
        className="dv-disc dv-t order-2 flex size-11 shrink-0 items-center justify-center rounded-full border-0 text-ink lg:order-4"
      >
        <SettingsIcon size={20} strokeWidth={1.8} />
      </button>

      {/* Controls cluster */}
      <div className="order-3 flex w-full flex-wrap items-center gap-2.5 lg:w-auto">
        {/* Status chip */}
        <div className="order-2 flex min-h-11 items-center gap-2 rounded-full px-1 font-mono text-[11px] tracking-[1.5px] whitespace-nowrap text-ink-2 sm:order-1 sm:px-3.5">
          <span
            aria-hidden="true"
            className={`dv-blink size-[7px] shrink-0 rounded-full ${statusDot}`}
          />
          {statusText}
        </div>

        {/* Voice input is fixed: Wispr Flow only (no other speech-to-text engine). */}
        <p className="dv-recess order-1 m-0 flex min-h-12 w-full items-center justify-center rounded-full px-[18px] font-mono text-[12px] tracking-[1.5px] whitespace-nowrap text-ink sm:order-2 sm:w-auto">
          VOICE · WISPR FLOW
        </p>

        {/* Parda privacy curtain switch. Exactly one in the DOM. */}
        <button
          id="curtain-toggle-btn"
          type="button"
          role="switch"
          aria-checked={curtainEnabled}
          aria-label={`${PARDA_VISIBLE_LABEL}: camera privacy curtain`}
          onClick={onToggleCurtain}
          className="order-3 ml-auto flex min-h-12 items-center gap-3 rounded-full border-0 bg-transparent py-0 pr-1.5 pl-4 font-mono text-[12px] tracking-[1.5px] text-ink sm:ml-0"
        >
          {PARDA_VISIBLE_LABEL}
          <span
            aria-hidden="true"
            className={`dv-recess dv-t box-border flex h-[34px] w-[60px] shrink-0 items-center rounded-full p-1 ${
              curtainEnabled ? 'justify-end bg-ink!' : 'justify-start'
            }`}
          >
            <span className="dv-disc size-[26px] rounded-full" />
          </span>
        </button>
      </div>
    </header>
  );
}
