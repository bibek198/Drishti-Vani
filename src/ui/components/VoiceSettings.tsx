import { useId, useSyncExternalStore } from 'react';
import {
  getVoicePreference,
  setVoicePreference,
  subscribeVoicePreference,
  type VoicePreference,
} from '../../engine/audio/voiceSettings';

const OPTIONS: ReadonlyArray<{ value: VoicePreference; label: string }> = [
  { value: 'natural', label: 'NATURAL (SARVAM)' },
  { value: 'device', label: 'DEVICE' },
];

/** Settings → Reply voice: Sarvam Bulbul for every reply, or the phone's own voices. */
export function VoiceSettings() {
  const uid = useId();
  const titleId = `${uid}-voice`;
  const hintId = `${uid}-voice-hint`;
  const preference = useSyncExternalStore(
    subscribeVoicePreference,
    getVoicePreference,
    getVoicePreference,
  );

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2.5">
      <h3
        id={titleId}
        className="m-0 px-1 font-mono text-[11px] font-normal tracking-[2px] text-ink-2"
      >
        REPLY VOICE
      </h3>
      <div className="dv-card flex flex-col gap-3 rounded-[24px] p-4">
        <p id={hintId} className="m-0 px-1 text-[14px] text-ink-2">
          Natural speaks replies with Sarvam when the server has a key and you have allowed cloud
          use; the phone voice takes over instantly if it is slow or offline. Danger alerts never
          wait for the network.
        </p>
        <div
          role="radiogroup"
          aria-labelledby={titleId}
          aria-describedby={hintId}
          className="flex gap-2"
        >
          {OPTIONS.map((option) => {
            const selected = preference === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  setVoicePreference(option.value);
                }}
                className={`dv-t min-h-12 flex-1 rounded-[16px] font-mono text-[12px] font-bold tracking-[1.5px] ${
                  selected ? 'bg-ink! text-bg' : 'dv-recess text-ink'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
