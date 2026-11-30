import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { LanguageTag, SimulatorActionId, SimulatorTriggerAction } from '../../contracts';
import { buildSimulatorAction, SIMULATOR_BUTTONS } from '../simulator/presets';
import type { SimulatorButton } from '../simulator/presets';
import {
  AlertIcon,
  BanknoteIcon,
  ChevronDownIcon,
  EyeIcon,
  PathIcon,
  PillIcon,
  SearchIcon,
  ShieldIcon,
} from './icons';
import type { IconProps } from './icons';

interface QuickTestDrawerProps {
  curtainEnabled: boolean;
  cloudConfigured: boolean;
  onTrigger: (action: SimulatorTriggerAction) => void;
}

const LANGUAGES: ReadonlyArray<{ tag: LanguageTag; label: string }> = [
  { tag: 'hi-IN', label: 'HINDI' },
  { tag: 'gu-IN', label: 'GUJARATI' },
  { tag: 'en-IN', label: 'ENGLISH' },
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

/** Tint of the small icon square (decorative; icon colours are non-text). */
function iconTint(b: SimulatorButton): string {
  if (b.tone === 'danger') return 'bg-emergency/20 text-emergency-soft';
  if (b.actionId === 'TRIGGER_PRIVACY_TOGGLE') return 'bg-sentinel/15 text-sentinel';
  if (b.cloud) return 'bg-speaking/15 text-speaking';
  return 'bg-primary-soft text-primary';
}

/**
 * Evaluator test bench (UI brief §6): fires the exact same pipelines as speech, for noisy
 * halls. Collapsible so it never pushes the camera view off a phone screen.
 */
export function QuickTestDrawer({
  curtainEnabled,
  cloudConfigured,
  onTrigger,
}: QuickTestDrawerProps) {
  const [open, setOpen] = useState(true);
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

  return (
    <section
      aria-label="Evaluator Quick-Test Controls"
      className="flex min-h-0 shrink flex-col px-3 pt-3 lg:px-0 lg:pt-0"
    >
      <div className="dv-glass rounded-card flex min-h-0 flex-col overflow-hidden">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="quick-test-grid"
          onClick={() => {
            setOpen((v) => !v);
          }}
          className="dv-focus hover:bg-glass flex min-h-14 w-full shrink-0 items-center justify-between gap-3 rounded-card px-4 py-3 text-left transition-colors"
        >
          <span className="min-w-0">
            <span className="text-text block text-[15px] leading-tight font-semibold">
              Test bench
            </span>
            <span className="text-muted mt-0.5 block text-[13px] leading-tight">
              Simulate queries without speaking
            </span>
          </span>
          <span
            aria-hidden="true"
            className="bg-glass-strong border-hairline text-muted flex size-8 shrink-0 items-center justify-center rounded-full border"
          >
            <ChevronDownIcon
              size={16}
              className={`transition-transform duration-200 motion-reduce:transition-none ${
                open ? '' : '-rotate-90'
              }`}
            />
          </span>
        </button>

        {open && (
          <div id="quick-test-grid" className="dv-scroll min-h-0 overflow-y-auto px-4 pb-4">
            <div
              role="radiogroup"
              aria-label="Simulated query language"
              className="bg-glass border-hairline mb-3 flex gap-1 rounded-[12px] border p-1"
            >
              {LANGUAGES.map(({ tag, label }) => {
                const active = language === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setLanguage(tag);
                    }}
                    className={`dv-focus min-h-12 flex-1 rounded-[9px] px-2 text-[12px] font-semibold tracking-[0.08em] transition-colors duration-150 ${
                      active
                        ? 'bg-glass-hover text-text border-hairline-strong border shadow-[0_1px_2px_rgb(0_0_0/0.4),0_1px_0_rgb(255_255_255/0.06)_inset]'
                        : 'text-muted hover:text-text border border-transparent'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {SIMULATOR_BUTTONS.map((b) => {
                const action = buildSimulatorAction(b.actionId, language, curtainEnabled);
                const isFlash = flashing === b.actionId;
                const danger = b.tone === 'danger';
                const Icon = TILE_ICON[b.actionId];
                const base = danger
                  ? 'bg-emergency/15 border-emergency/40 hover:bg-emergency/25'
                  : 'bg-glass border-hairline hover:bg-glass-hover hover:border-hairline-strong';
                const flash = danger
                  ? 'bg-emergency-darkest border-emergency'
                  : 'bg-primary border-primary';
                const titleColour = isFlash
                  ? danger
                    ? 'text-text'
                    : 'text-surface'
                  : danger
                    ? 'text-emergency-soft'
                    : 'text-text';
                const hintColour = isFlash
                  ? danger
                    ? 'text-text'
                    : 'text-surface'
                  : danger
                    ? 'text-emergency-soft'
                    : 'text-muted';
                const tint = isFlash
                  ? danger
                    ? 'bg-black/20 text-text'
                    : 'bg-black/10 text-surface'
                  : iconTint(b);
                return (
                  <button
                    key={b.actionId}
                    type="button"
                    data-action={b.actionId}
                    onClick={() => {
                      fire(b.actionId);
                    }}
                    className={`sim-btn dv-focus rounded-tile flex min-h-14 items-center gap-3 border px-3 py-2.5 text-left transition-colors duration-75 ${
                      b.wide ? 'col-span-2' : ''
                    } ${isFlash ? flash : base}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex size-8 shrink-0 items-center justify-center rounded-[9px] ${tint}`}
                    >
                      <Icon size={17} />
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span
                        className={`text-[15px] leading-tight font-semibold break-words ${titleColour}`}
                      >
                        {b.actionId === 'TRIGGER_EMERGENCY_SIM'
                          ? 'Simulate hazard'
                          : action.simulatedTranscript}
                      </span>
                      <span className={`text-[12px] leading-snug ${hintColour}`}>
                        {b.cloud && !cloudConfigured ? `${b.hint} — key not set` : b.hint}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
