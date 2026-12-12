import { useId, useSyncExternalStore } from 'react';
import {
  getDepthPreference,
  isDepthCapable,
  isTouchPhone,
  setDepthPreference,
  subscribeDepthPreference,
  type DepthPreference,
} from '../../engine/vision/depth/depthSettings';

const OPTIONS: ReadonlyArray<{ value: DepthPreference; label: string }> = [
  { value: 'auto', label: 'AUTO' },
  { value: 'on', label: 'ON' },
  { value: 'off', label: 'OFF' },
];

/** Settings → Depth sensing: stairs, kerbs, drains and head-height obstacles (uses more battery). */
export function DepthSettings() {
  const uid = useId();
  const titleId = `${uid}-depth`;
  const hintId = `${uid}-depth-hint`;
  const preference = useSyncExternalStore(
    subscribeDepthPreference,
    getDepthPreference,
    getDepthPreference,
  );
  const autoMeans = !isTouchPhone()
    ? 'off on laptops and desktops'
    : isDepthCapable()
      ? 'on for this phone'
      : 'off for this phone';

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2.5">
      <h3
        id={titleId}
        className="m-0 px-1 font-mono text-[11px] font-normal tracking-[2px] text-ink-2"
      >
        DEPTH SENSING
      </h3>
      <div className="dv-card flex flex-col gap-3 rounded-[24px] p-4">
        <p id={hintId} className="m-0 px-1 text-[14px] text-ink-2">
          Warns about steps down, kerbs, open drains and low branches. Uses more battery. Auto is{' '}
          {autoMeans}.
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
                  setDepthPreference(option.value);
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
