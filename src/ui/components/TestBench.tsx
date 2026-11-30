import { useEffect, useId, useRef, useState } from 'react';
import type { LanguageTag, SimulatorActionId, SimulatorTriggerAction } from '../../contracts';
import { buildSimulatorAction, SIMULATOR_BUTTONS } from '../simulator/presets';
import type { SimulatorButton } from '../simulator/presets';

export interface TestBenchProps {
  curtainEnabled: boolean;
  cloudConfigured: boolean;
  online: boolean;
  vehicleInView: boolean;
  onTrigger: (action: SimulatorTriggerAction) => void;
  /** 'inline' = desktop side panel card; 'sheet' = content inside the mobile bottom sheet. */
  variant: 'inline' | 'sheet';
}

const LANGUAGES: ReadonlyArray<{ tag: LanguageTag; label: string }> = [
  { tag: 'hi-IN', label: 'HINDI' },
  { tag: 'gu-IN', label: 'GUJARATI' },
  { tag: 'en-IN', label: 'ENGLISH' },
];

const FLASH_MS = 150;

/** Icon paths from the design (24×24, stroked). */
const TILE_ICON: Record<SimulatorActionId, string> = {
  TRIGGER_FIND_BOTTLE: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20 20l-4-4',
  TRIGGER_CLEARANCE_CHECK: 'M9 3L5 21M15 3l4 18M12 5v2M12 11v2M12 17v2',
  TRIGGER_SCENE_SUMMARY:
    'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z',
  TRIGGER_CURRENCY_CHECK:
    'M3 7h18v10H3zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5zM6.5 10v4M17.5 10v4',
  TRIGGER_MEDICINE_OCR:
    'M10.5 20.5l10-10a4.95 4.95 0 0 0-7-7l-10 10a4.95 4.95 0 0 0 7 7zM8.5 8.5l7 7',
  TRIGGER_PRIVACY_TOGGLE: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z',
  TRIGGER_EMERGENCY_SIM: '',
};

/** Why a tile cannot run right now (visible mono tag + spoken explanation), or null. */
function disabledReason(
  b: SimulatorButton,
  cloudConfigured: boolean,
  online: boolean,
  vehicleInView: boolean,
): { tag: string; detail: string } | null {
  if (b.cloud && !online) return { tag: 'OFFLINE', detail: 'Offline — cloud reading is paused' };
  if (b.cloud && !cloudConfigured)
    return { tag: 'KEY NOT SET', detail: 'Needs a Gemini key — cloud reading is off' };
  if (b.actionId === 'TRIGGER_EMERGENCY_SIM' && !vehicleInView) {
    return {
      tag: 'NO VEHICLE IN VIEW',
      detail: 'No vehicle in view — point the camera at a car, bike, bus or truck',
    };
  }
  return null;
}

function ChevronDisc({ open }: { open: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
      className={`dv-t ${open ? 'rotate-180' : ''}`}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/**
 * Evaluator test bench: fires the exact same pipelines as speech, for noisy halls.
 * The hazard tile only runs on a real detected vehicle.
 */
export function TestBench({
  curtainEnabled,
  cloudConfigured,
  online,
  vehicleInView,
  onTrigger,
  variant,
}: TestBenchProps) {
  const uid = useId();
  const [language, setLanguage] = useState<LanguageTag>('hi-IN');
  const [open, setOpen] = useState(true);
  const [lastRun, setLastRun] = useState<SimulatorActionId | null>(null);
  const [flashing, setFlashing] = useState<SimulatorActionId | null>(null);
  const flashTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const fire = (actionId: SimulatorActionId): void => {
    onTrigger(buildSimulatorAction(actionId, language, curtainEnabled));
    setLastRun(actionId === 'TRIGGER_EMERGENCY_SIM' ? null : actionId);
    setFlashing(actionId);
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => {
      setFlashing(null);
    }, FLASH_MS);
  };

  const tiles = SIMULATOR_BUTTONS.filter((b) => b.actionId !== 'TRIGGER_EMERGENCY_SIM');
  const hazardButton = SIMULATOR_BUTTONS.find((b) => b.actionId === 'TRIGGER_EMERGENCY_SIM');
  const hazardReason = hazardButton
    ? disabledReason(hazardButton, cloudConfigured, online, vehicleInView)
    : null;
  const hazardDisabled = hazardReason !== null;
  const hazardReasonId = `${uid}-hazard-reason`;
  const contentId = `${uid}-content`;

  const content = (
    <div id={contentId} className="flex flex-col gap-4">
      <div
        role="radiogroup"
        aria-label="Simulated query language"
        className="dv-recess grid grid-cols-3 gap-[2px] rounded-full p-1"
      >
        {LANGUAGES.map(({ tag, label }) => {
          const active = language === tag;
          return (
            <button
              key={tag}
              type="button"
              role="radio"
              aria-checked={active}
              data-lang={tag}
              onClick={() => {
                setLanguage(tag);
              }}
              className={`dv-t min-h-11 cursor-pointer rounded-full border-0 bg-transparent px-1 font-mono text-[12px] tracking-[2px] ${
                active ? 'dv-on text-ink' : 'text-ink-2'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3">
        {tiles.map((b) => {
          const action = buildSimulatorAction(b.actionId, language, curtainEnabled);
          const reason = disabledReason(b, cloudConfigured, online, vehicleInView);
          const disabled = reason !== null;
          const on = lastRun === b.actionId && !disabled;
          const pressed = flashing === b.actionId && !disabled;
          const reasonId = `${uid}-${b.actionId}-reason`;

          const surface = on
            ? 'bg-ink! text-card border-0'
            : disabled
              ? 'text-ink-2 border border-dashed border-[#b9b9b4] shadow-none!'
              : 'text-ink border-0';
          const tagCls = on
            ? 'border-white/25 text-card'
            : disabled
              ? 'border-dashed border-[#b9b9b4] text-ink-2'
              : b.cloud
                ? 'border-[#b9b9b4] text-ink-2'
                : 'border-[#b9b9b4] text-ink';

          return (
            <button
              key={b.actionId}
              type="button"
              data-action={b.actionId}
              aria-disabled={disabled || undefined}
              aria-describedby={disabled ? reasonId : undefined}
              onClick={() => {
                if (disabled) return;
                fire(b.actionId);
              }}
              className={`dv-card dv-tile dv-t sim-btn flex min-h-[132px] flex-col gap-3 rounded-[22px] p-3.5 text-left ${surface} ${
                disabled ? 'cursor-not-allowed' : 'cursor-pointer'
              } ${pressed ? 'scale-[0.985]' : ''}`}
            >
              <span className="flex w-full items-start justify-between gap-2">
                <span
                  aria-hidden="true"
                  className={`${on ? 'dv-disc-dk text-screen-text' : disabled ? 'dv-recess text-ink-2' : 'dv-disc text-ink'} dv-t flex size-10 flex-none items-center justify-center rounded-full`}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d={TILE_ICON[b.actionId]} />
                  </svg>
                </span>
                <span
                  className={`rounded-full border px-[9px] py-1 font-mono text-[10px] leading-none tracking-[1.5px] ${tagCls}`}
                >
                  {b.badge}
                </span>
              </span>
              <span className="text-[17px] leading-[1.25] font-semibold break-words">
                {action.simulatedTranscript}
              </span>
              {reason ? (
                <span
                  id={reasonId}
                  className="text-ink-2 font-mono text-[10px] leading-[1.4] tracking-[1px]"
                >
                  {b.description} · {reason.tag}
                  <span className="sr-only"> — {reason.detail}</span>
                </span>
              ) : (
                <span
                  className={`font-mono text-[10px] leading-[1.4] tracking-[1px] ${on ? 'text-screen-muted' : 'text-ink-2'}`}
                >
                  {b.description}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        data-action="TRIGGER_EMERGENCY_SIM"
        aria-disabled={hazardDisabled || undefined}
        aria-describedby={hazardDisabled ? hazardReasonId : undefined}
        onClick={() => {
          if (hazardDisabled) return;
          fire('TRIGGER_EMERGENCY_SIM');
        }}
        className={`dv-card dv-tile dv-t sim-btn flex min-h-[68px] items-center justify-between gap-3 rounded-[22px] py-3 pr-[18px] pl-3 text-left ${
          hazardDisabled
            ? 'text-ink-2 cursor-not-allowed border border-dashed border-[#b9b9b4] shadow-none!'
            : 'text-ink cursor-pointer border-0'
        } ${flashing === 'TRIGGER_EMERGENCY_SIM' && !hazardDisabled ? 'scale-[0.985]' : ''}`}
      >
        <span className="flex items-center gap-3.5">
          <span
            aria-hidden="true"
            className="dv-disc flex size-11 flex-none items-center justify-center rounded-full"
          >
            <span
              className={`size-3 rounded-full ${
                hazardDisabled
                  ? 'bg-[#8a8a87]'
                  : 'bg-red shadow-[0_0_0_4px_rgba(215,25,33,0.14),0_0_14px_#D71921]'
              }`}
            />
          </span>
          <span className="font-dot text-[20px] font-black tracking-[1px]">SIMULATE HAZARD</span>
        </span>
        {hazardReason ? (
          <span
            id={hazardReasonId}
            className="text-ink-2 text-right font-mono text-[10px] leading-[1.4] tracking-[1px]"
          >
            {hazardReason.tag}
            <span className="sr-only"> — {hazardReason.detail}</span>
          </span>
        ) : (
          <span className="text-ink-2 text-right font-mono text-[10px] leading-[1.4] tracking-[1px]">
            VEHICLE IN VIEW · 880 HZ · ALERT · HAPTICS
          </span>
        )}
      </button>
    </div>
  );

  if (variant === 'sheet') return content;

  return (
    <section
      aria-labelledby={`${uid}-title`}
      className="dv-card flex flex-col gap-4 rounded-[28px] p-[22px]"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2
            id={`${uid}-title`}
            className="font-dot text-ink m-0 text-[24px] font-black tracking-[1px]"
          >
            TEST BENCH
          </h2>
          <p className="text-ink-2 text-[14px]">Simulate queries without speaking</p>
        </div>
        <button
          type="button"
          aria-label={open ? 'Collapse test bench' : 'Expand test bench'}
          aria-expanded={open}
          aria-controls={open ? contentId : undefined}
          onClick={() => {
            setOpen((v) => !v);
          }}
          className="dv-disc dv-t text-ink flex size-11 flex-none cursor-pointer items-center justify-center rounded-full border-0"
        >
          <ChevronDisc open={open} />
        </button>
      </div>
      {open && content}
    </section>
  );
}
