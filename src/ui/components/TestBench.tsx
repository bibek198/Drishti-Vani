import { useEffect, useId, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { LanguageTag, SimulatorActionId, SimulatorTriggerAction } from '../../contracts';
import { buildSimulatorAction, SIMULATOR_BUTTONS } from '../simulator/presets';
import type { SimulatorButton } from '../simulator/presets';
import {
  AlertIcon,
  BanknoteIcon,
  CheckIcon,
  CloudIcon,
  EyeIcon,
  KeyIcon,
  PathIcon,
  PillIcon,
  SearchIcon,
  ShieldIcon,
  ShieldLockIcon,
} from './icons';
import type { IconProps } from './icons';

export interface TestBenchProps {
  curtainEnabled: boolean;
  cloudConfigured: boolean;
  online: boolean;
  vehicleInView: boolean;
  onTrigger: (action: SimulatorTriggerAction) => void;
  /** 'inline' = desktop side panel card; 'sheet' = content inside the mobile bottom sheet. */
  variant: 'inline' | 'sheet';
}

const LANGUAGES: ReadonlyArray<{
  tag: LanguageTag;
  label: string;
  native?: { text: string; lang: string };
}> = [
  { tag: 'hi-IN', label: 'Hindi', native: { text: 'हिन्दी', lang: 'hi' } },
  { tag: 'gu-IN', label: 'Gujarati', native: { text: 'ગુજરાતી', lang: 'gu' } },
  { tag: 'en-IN', label: 'English' },
];

const FLASH_MS = 150;

const TILE_ICON: Record<SimulatorActionId, (p: IconProps) => ReactElement> = {
  TRIGGER_FIND_BOTTLE: SearchIcon,
  TRIGGER_CLEARANCE_CHECK: PathIcon,
  TRIGGER_SCENE_SUMMARY: EyeIcon,
  TRIGGER_CURRENCY_CHECK: BanknoteIcon,
  TRIGGER_MEDICINE_OCR: PillIcon,
  TRIGGER_PRIVACY_TOGGLE: ShieldIcon,
  TRIGGER_EMERGENCY_SIM: AlertIcon,
};

/** Why a tile cannot run right now, or null when it can. */
function disabledReason(
  b: SimulatorButton,
  cloudConfigured: boolean,
  online: boolean,
  vehicleInView: boolean,
): { text: string; icon: (p: IconProps) => ReactElement } | null {
  if (b.cloud && !online) return { text: 'Offline — cloud reading is paused', icon: CloudIcon };
  if (b.cloud && !cloudConfigured)
    return { text: 'Needs a Gemini key — cloud reading is off', icon: KeyIcon };
  if (b.actionId === 'TRIGGER_EMERGENCY_SIM' && !vehicleInView) {
    return {
      text: 'No vehicle in view — point the camera at a car, bike, bus or truck',
      icon: EyeIcon,
    };
  }
  return null;
}

function badgeClass(b: SimulatorButton): string {
  switch (b.badge) {
    case 'Cloud':
      return 'bg-info-soft text-info-text border-info-text/30';
    case 'Voice command':
      return 'bg-success-soft text-success-text border-success-text/30';
    case 'Safety':
      // Opaque surface: the hazard tile itself is red-tinted, so a tinted badge on it would
      // stack two tints and drop below AAA. #FCA5A5 on surface-1 = 7.25:1; light #991B1B = 7.3:1.
      return 'bg-surface-1 text-danger-text border-danger-text/40';
    default:
      return 'bg-accent-soft text-accent-text border-accent-border';
  }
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
    setFlashing(actionId);
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => {
      setFlashing(null);
    }, FLASH_MS);
  };

  const content = (
    <div className="flex flex-col gap-4">
      <div
        role="radiogroup"
        aria-label="Test language"
        className="bg-surface-2 border-line grid grid-cols-3 gap-1 rounded-lg border p-1"
      >
        {LANGUAGES.map(({ tag, label, native }) => {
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
              className={`flex min-h-12 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-center text-[16px] leading-tight font-semibold transition-colors duration-150 ${
                active ? 'bg-accent text-on-accent shadow-e1' : 'text-fg hover:bg-surface-3'
              }`}
            >
              {active && <CheckIcon size={16} className="shrink-0" />}
              <span className="flex flex-wrap justify-center gap-x-1">
                <span>{label}</span>
                {native && <span lang={native.lang}>{native.text}</span>}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
        {SIMULATOR_BUTTONS.map((b) => {
          const action = buildSimulatorAction(b.actionId, language, curtainEnabled);
          const reason = disabledReason(b, cloudConfigured, online, vehicleInView);
          const disabled = reason !== null;
          const isFlash = flashing === b.actionId && !disabled;
          const hazard = b.actionId === 'TRIGGER_EMERGENCY_SIM';
          const danger = hazard && !disabled;
          const Icon =
            b.actionId === 'TRIGGER_PRIVACY_TOGGLE' && curtainEnabled
              ? ShieldLockIcon
              : TILE_ICON[b.actionId];
          const reasonId = `${uid}-${b.actionId}-reason`;
          const title = hazard ? 'Check approaching vehicle' : action.simulatedTranscript;

          const surface = isFlash
            ? danger
              ? 'bg-danger-deep border-danger-deep text-white'
              : 'bg-accent border-accent text-on-accent'
            : disabled
              ? 'bg-surface-2 border-line border-dashed text-fg-secondary'
              : danger
                ? 'bg-danger-soft border-danger-text/40 text-danger-text hover:border-danger-text'
                : 'bg-surface-2 border-line text-fg hover:border-line-strong hover:bg-surface-3';
          const subtle = isFlash ? '' : danger ? 'text-danger-text' : 'text-fg-secondary';
          const tint = isFlash
            ? 'bg-surface-0/20'
            : disabled
              ? 'bg-surface-3 text-fg-secondary'
              : danger
                ? 'bg-danger-soft text-danger-text'
                : badgeClass(b);
          const ReasonIcon = reason?.icon;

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
              className={`sim-btn flex min-h-[104px] flex-col items-start justify-start gap-1.5 rounded-lg border p-3 text-left transition-colors duration-75 ${
                b.wide ? 'min-[360px]:col-span-2' : ''
              } ${disabled ? 'cursor-not-allowed' : ''} ${surface}`}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span
                  aria-hidden="true"
                  className={`flex size-8 shrink-0 items-center justify-center rounded-md ${tint}`}
                >
                  <Icon size={18} />
                </span>
                <span
                  className={`rounded-pill border px-2 py-0.5 text-[14px] leading-tight font-semibold ${
                    isFlash
                      ? 'border-current'
                      : disabled
                        ? 'bg-surface-3 border-line'
                        : badgeClass(b)
                  }`}
                >
                  {b.badge}
                </span>
              </span>
              <span className="line-clamp-2 text-[16px] leading-snug font-semibold break-words">
                {title}
              </span>
              {reason && ReasonIcon ? (
                <span
                  id={reasonId}
                  className="text-fg flex items-start gap-1.5 text-[14px] leading-snug font-medium"
                >
                  <ReasonIcon size={16} className="mt-0.5 shrink-0" />
                  <span>{reason.text}</span>
                </span>
              ) : (
                <span className={`text-[14px] leading-snug ${subtle}`}>{b.description}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  if (variant === 'sheet') return content;

  return (
    <section aria-labelledby={`${uid}-title`} className="dv-card rounded-xl p-5 lg:p-6">
      <header className="mb-4">
        <h2 id={`${uid}-title`} className="text-fg text-[20px] leading-tight font-semibold">
          Test bench
        </h2>
        <p className="text-fg-secondary mt-1 text-[16px] leading-snug">
          Run the same pipelines as speech, without talking
        </p>
      </header>
      {content}
    </section>
  );
}
