import { useState } from 'react';
import type { SpeechMode } from '../../engine/runtime';
import { KeyboardIcon, MicIcon } from './icons';

export interface DictationFieldProps {
  inputRef: React.RefObject<HTMLInputElement>;
  speechEngine: SpeechMode;
  /** Live text while Wispr Flow is typing (mirrors the field). */
  interim: string;
}

/**
 * The visible Wispr Flow target. Wispr Flow (desktop dictation) types into this field; the
 * engine bridge listens to input/Enter on it and clears it on commit — no submit logic here.
 * Doubles as a typing fallback on phones.
 */
export function DictationField({ inputRef, speechEngine, interim }: DictationFieldProps) {
  const [focused, setFocused] = useState(false);
  const wispr = speechEngine === 'WISPR_FLOW_DESKTOP';
  const typing = focused && interim.trim() !== '';

  return (
    <div className="dv-card flex flex-col gap-2.5 rounded-xl p-4 lg:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="wispr-dictation-input" className="text-fg text-[16px] font-semibold">
          Ask Drishti-Vani
        </label>
        <span
          className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-[14px] font-semibold ${
            wispr
              ? 'bg-accent-soft text-accent-text border-accent-border'
              : 'bg-surface-2 text-fg-secondary border-line'
          }`}
        >
          {wispr ? <MicIcon size={14} /> : <KeyboardIcon size={14} />}
          {wispr ? 'Powered by Wispr Flow dictation' : 'Typing also works'}
        </span>
      </div>

      <div className="relative">
        <span
          aria-hidden="true"
          className="text-fg-secondary pointer-events-none absolute top-1/2 left-4 -translate-y-1/2"
        >
          {wispr ? <MicIcon size={22} /> : <KeyboardIcon size={22} />}
        </span>
        <input
          ref={inputRef}
          id="wispr-dictation-input"
          type="text"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="send"
          aria-describedby="wispr-dictation-hint"
          placeholder="Hold Fn and speak with Wispr Flow — or type a question"
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          className="bg-surface-2 border-line-strong text-fg placeholder:text-fg-secondary focus:border-accent-border min-h-14 w-full rounded-lg border py-3 pr-4 pl-12 text-[18px] transition-colors duration-150"
        />
      </div>

      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        <p id="wispr-dictation-hint" className="text-fg-secondary text-[14px]">
          Press Enter to send
        </p>
        {typing && (
          <p className="text-accent-text inline-flex items-center gap-2 text-[14px] font-semibold">
            <span aria-hidden="true" className="dv-wave dv-wave-fast h-4">
              <span />
              <span />
              <span />
              <span />
              <span />
            </span>
            Wispr Flow is typing…
          </p>
        )}
      </div>
    </div>
  );
}
