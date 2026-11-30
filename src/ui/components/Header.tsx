import type { SpeechMode } from '../../engine/runtime';

interface HeaderProps {
  curtainEnabled: boolean;
  onToggleCurtain: () => void;
  speechEngine: SpeechMode;
  webSpeechSupported: boolean;
  microphoneActive: boolean;
  onSpeechEngineChange: (mode: SpeechMode) => void;
}

/** Top utility header: identity, privacy curtain switch, speech engine badge (UI brief §3.1). */
export function Header({
  curtainEnabled,
  onToggleCurtain,
  speechEngine,
  webSpeechSupported,
  microphoneActive,
  onSpeechEngineChange,
}: HeaderProps) {
  const isWispr = speechEngine === 'WISPR_FLOW_DESKTOP';
  const engineLabel = isWispr
    ? 'WISPR FLOW: READY'
    : `WEB SPEECH hi-IN: ${microphoneActive ? 'ON' : 'OFF'}`;

  return (
    <header
      role="banner"
      className="border-border flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
    >
      <h1 className="text-primary text-xl font-extrabold tracking-wide">DRISHTI-VANI</h1>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onSpeechEngineChange(isWispr ? 'WEB_SPEECH_MOBILE' : 'WISPR_FLOW_DESKTOP');
          }}
          disabled={isWispr && !webSpeechSupported}
          aria-label={`${engineLabel}. Speech input is ${isWispr ? 'Wispr Flow desktop dictation' : 'browser Web Speech in Hindi'}; activate to switch.`}
          className="bg-surface-alt border-border text-text focus-visible:outline-primary min-h-12 rounded-lg border px-3 font-mono text-sm font-bold focus-visible:outline-2 disabled:opacity-60"
        >
          {engineLabel}
        </button>
        <button
          id="curtain-toggle-btn"
          type="button"
          role="switch"
          aria-checked={curtainEnabled}
          aria-label="Toggle camera privacy curtain"
          onClick={onToggleCurtain}
          className={`min-h-12 rounded-lg border-2 px-3 text-sm font-bold focus-visible:outline-2 focus-visible:outline-white ${
            curtainEnabled
              ? 'bg-primary text-surface border-primary'
              : 'bg-surface-alt text-text border-primary'
          }`}
        >
          🛡️ PARDA: {curtainEnabled ? 'ON' : 'OFF'}
        </button>
      </div>
    </header>
  );
}
