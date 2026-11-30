import { useEffect, useRef, useState } from 'react';
import type { LanguageTag, SimulatorActionId, SimulatorTriggerAction } from '../../contracts';
import { buildSimulatorAction, SIMULATOR_BUTTONS } from '../simulator/presets';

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
      className="flex min-h-0 shrink flex-col overflow-y-auto px-3 pt-3"
    >
      <div className="bg-surface-alt/60 border-border rounded-xl border">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="quick-test-grid"
          onClick={() => {
            setOpen((v) => !v);
          }}
          className="text-muted hover:text-text flex min-h-12 w-full items-center justify-between px-3 font-mono text-xs font-bold tracking-wider uppercase"
        >
          <span>Simulator controls (evaluator test bench)</span>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        </button>

        {open && (
          <div id="quick-test-grid" className="px-3 pb-3">
            <div
              role="radiogroup"
              aria-label="Simulated query language"
              className="mb-2 flex gap-2"
            >
              {LANGUAGES.map(({ tag, label }) => (
                <button
                  key={tag}
                  type="button"
                  role="radio"
                  aria-checked={language === tag}
                  onClick={() => {
                    setLanguage(tag);
                  }}
                  className={`min-h-12 flex-1 rounded-lg border px-2 font-mono text-xs font-bold ${
                    language === tag
                      ? 'bg-primary text-surface border-primary'
                      : 'bg-surface text-text border-border'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {SIMULATOR_BUTTONS.map((b) => {
                const action = buildSimulatorAction(b.actionId, language, curtainEnabled);
                const isFlash = flashing === b.actionId;
                const danger = b.tone === 'danger';
                const base = danger
                  ? 'bg-emergency/20 border-emergency text-emergency-soft'
                  : 'bg-surface-alt border-primary text-text';
                const flash = danger
                  ? 'bg-emergency-deep border-emergency text-text'
                  : 'bg-primary border-primary text-surface';
                return (
                  <button
                    key={b.actionId}
                    type="button"
                    data-action={b.actionId}
                    onClick={() => {
                      fire(b.actionId);
                    }}
                    className={`sim-btn flex min-h-12 flex-col items-start justify-center rounded-lg border-[1.5px] px-3 py-2 text-left transition-colors duration-75 ${
                      b.wide ? 'col-span-2' : ''
                    } ${isFlash ? flash : base}`}
                  >
                    <span className="text-sm leading-tight font-bold">
                      <span aria-hidden="true">{b.icon} </span>
                      {b.actionId === 'TRIGGER_EMERGENCY_SIM'
                        ? 'SIMULATE HAZARD!'
                        : action.simulatedTranscript}
                    </span>
                    <span className={`font-mono text-[11px] ${isFlash ? '' : 'text-muted'}`}>
                      {b.cloud && !cloudConfigured ? `${b.hint} — key not set` : b.hint}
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
