import { useState } from 'react';
import type { SpeechMode } from '../../engine/runtime';

export interface DictationFieldProps {
  inputRef: React.RefObject<HTMLInputElement>;
  speechEngine: SpeechMode;
  /** Live text while Wispr Flow is typing (mirrors the field). */
  interim: string;
}

/**
 * The visible Wispr Flow target (design: the recessed input pill at the foot of the transcript
 * card). Wispr Flow (desktop hotkey or mobile bubble) types into this field; the engine bridge
 * listens to input/Enter on it and clears it on commit, so there is no submit logic here. The
 * send disc just replays an Enter keydown so the bridge commits. Sighted helpers can type too.
 */
export function DictationField({ inputRef, speechEngine, interim }: DictationFieldProps) {
  const [focused, setFocused] = useState(false);
  const mobile = speechEngine === 'WISPR_FLOW_MOBILE';
  const typing = focused && interim.trim() !== '';

  return (
    <div className="flex flex-col gap-2">
      <div className="dv-recess has-[input:focus-visible]:outline-ink flex items-center gap-[10px] rounded-full py-[5px] pr-[5px] pl-5 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-[3px] has-[input:focus-visible]:outline-solid">
        <label
          htmlFor="wispr-dictation-input"
          className="text-ink-2 flex-none font-mono text-[14px]"
        >
          <span aria-hidden="true">›</span>
          <span className="sr-only">Ask Drishti-Vani</span>
        </label>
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
          placeholder={
            mobile ? 'Speak with the Wispr Flow bubble' : 'Hold the Wispr Flow hotkey and speak'
          }
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          className="text-ink placeholder:text-ink-2 min-h-10 min-w-0 flex-1 border-0 bg-transparent font-mono text-[13px] outline-none focus-visible:outline-none"
        />
        <button
          type="button"
          aria-label="Send query"
          onClick={() => {
            inputRef.current?.dispatchEvent(
              new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
            );
          }}
          className="dv-disc-dk dv-t text-screen-text flex size-11 flex-none cursor-pointer items-center justify-center rounded-full border-0"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </div>

      <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 font-mono text-[11px] tracking-[1.5px]">
        <p id="wispr-dictation-hint" className="text-ink-2">
          VOICE INPUT: WISPR FLOW (REQUIRED) · {mobile ? 'BUBBLE' : 'HOTKEY'}
        </p>
        {typing && (
          <p className="text-ink inline-flex items-center gap-2">
            <span aria-hidden="true" className="dv-wave h-3.5">
              <span />
              <span />
              <span />
              <span />
              <span />
            </span>
            WISPR FLOW IS TYPING…
          </p>
        )}
      </div>
    </div>
  );
}
