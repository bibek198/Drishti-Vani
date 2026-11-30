interface WisprInputProps {
  inputRef: React.RefObject<HTMLInputElement>;
}

/**
 * Wispr Flow OS-dictation bridge: a visually hidden, always-focused text field. Wispr Flow
 * types the transcript here; the ingestion bridge commits it on Enter or after a short pause.
 */
export function WisprInput({ inputRef }: WisprInputProps) {
  return (
    <input
      ref={inputRef}
      id="wispr-dictation-input"
      type="text"
      aria-label="Voice query input. Dictate with Wispr Flow or type, then press Enter."
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      className="sr-only"
    />
  );
}
