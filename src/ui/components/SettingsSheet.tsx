import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { LanguageTag } from '../../contracts';
import type { SpeechMode } from '../../engine/runtime';
import type { ContrastPreference, ThemePreference } from '../hooks/usePreferences';
import type { SettingsActions, SettingsView } from '../types';
import { Sheet } from './Sheet';
import { CheckIcon, EyeIcon, KeyboardIcon, MicIcon, WaveformIcon } from './icons';

export interface SettingsSheetProps extends SettingsActions {
  open: boolean;
  onClose: () => void;
  settings: SettingsView;
}

interface Option<T extends string> {
  value: T;
  label: ReactNode;
  /** Secondary line (e.g. native script) shown under / beside the label. */
  hint?: ReactNode;
  disabled?: boolean;
}

interface RadioGroupProps<T extends string> {
  labelId: string;
  describedBy?: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  layout: 'segmented' | 'list';
}

/**
 * Accessible single-select group (WAI-ARIA radio pattern): one tab stop, arrow keys move
 * and select. Selected option = filled accent + check mark (never colour alone).
 */
function RadioGroup<T extends string>({
  labelId,
  describedBy,
  value,
  options,
  onChange,
  layout,
}: RadioGroupProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.filter((o) => !o.disabled);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, current: T): void => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key) || enabled.length === 0) return;
    e.preventDefault();
    const idx = enabled.findIndex((o) => o.value === current);
    let next = idx;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % enabled.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = (idx - 1 + enabled.length) % enabled.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = enabled.length - 1;
    const target = enabled[next];
    if (!target) return;
    onChange(target.value);
    refs.current[options.indexOf(target)]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      className={
        layout === 'segmented'
          ? 'bg-surface-2 border-line grid auto-cols-fr grid-flow-col gap-1 rounded-xl border p-1'
          : 'flex flex-col gap-2'
      }
    >
      {options.map((option, i) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={option.disabled}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              onChange(option.value);
            }}
            onKeyDown={(e) => {
              onKeyDown(e, value);
            }}
            className={`flex min-h-12 items-center gap-2 font-semibold motion-safe:transition-colors motion-safe:duration-[var(--dv-dur)] disabled:cursor-not-allowed ${
              layout === 'segmented'
                ? 'justify-center rounded-[9px] px-2 text-base'
                : 'min-h-14 justify-between rounded-lg border px-4 text-left text-base'
            } ${
              selected
                ? 'bg-accent text-on-accent shadow-e1 border-transparent'
                : layout === 'segmented'
                  ? 'text-fg-secondary hover:text-fg'
                  : 'bg-surface-2 border-line text-fg hover:border-line-strong'
            }`}
          >
            <span
              className={`flex min-w-0 ${
                layout === 'segmented' ? 'items-center gap-2' : 'flex-wrap items-baseline gap-x-2'
              }`}
            >
              {selected && layout === 'segmented' && <CheckIcon size={18} className="shrink-0" />}
              <span>{option.label}</span>
              {option.hint && (
                <span
                  className={`font-medium ${selected ? 'text-on-accent' : 'text-fg-secondary'}`}
                >
                  {option.hint}
                </span>
              )}
            </span>
            {layout === 'list' && (
              <span
                aria-hidden="true"
                className={`flex size-6 shrink-0 items-center justify-center rounded-full border-2 ${
                  selected ? 'border-on-accent bg-on-accent text-accent' : 'border-line-strong'
                }`}
              >
                {selected && <CheckIcon size={16} strokeWidth={2.5} />}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Section({
  title,
  titleId,
  icon,
  children,
}: {
  title: string;
  titleId: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={titleId}
      className="border-line border-t pt-5 first:border-t-0 first:pt-1"
    >
      <h3 id={titleId} className="text-fg mb-3 flex items-center gap-2 text-lg font-bold">
        <span className="text-accent-text">{icon}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

const THEME_OPTIONS: readonly Option<ThemePreference>[] = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

const CONTRAST_OPTIONS: readonly Option<ContrastPreference>[] = [
  { value: 'system', label: 'System' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Standard' },
];

const LANGUAGE_OPTIONS: readonly Option<LanguageTag>[] = [
  { value: 'hi-IN', label: 'Hindi', hint: <span lang="hi">हिन्दी</span> },
  { value: 'gu-IN', label: 'Gujarati', hint: <span lang="gu">ગુજરાતી</span> },
  { value: 'en-IN', label: 'English', hint: '+ Hinglish' },
];

/** Settings: voice input, listening, voice language and display preferences. */
export function SettingsSheet({
  open,
  onClose,
  settings,
  onSpeechEngineChange,
  onVoiceLanguageChange,
  onHandsFreeChange,
  onThemeChange,
  onContrastChange,
}: SettingsSheetProps) {
  const uid = useId();
  const ids = {
    voice: `${uid}-voice`,
    voiceHelp: `${uid}-voice-help`,
    listening: `${uid}-listening`,
    handsFree: `${uid}-hands-free`,
    handsFreeHelp: `${uid}-hands-free-help`,
    language: `${uid}-language`,
    display: `${uid}-display`,
    theme: `${uid}-theme`,
    contrast: `${uid}-contrast`,
  };

  const isWispr = settings.speechEngine === 'WISPR_FLOW_DESKTOP';
  const speechOptions: readonly Option<SpeechMode>[] = [
    { value: 'WISPR_FLOW_DESKTOP', label: 'Wispr Flow' },
    {
      value: 'WEB_SPEECH_MOBILE',
      label: 'Web Speech',
      disabled: !settings.webSpeechSupported && isWispr,
    },
  ];

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Settings"
      description="Voice, language and display"
      id="settings-sheet"
    >
      <div className="flex flex-col gap-6">
        <Section title="Voice input" titleId={ids.voice} icon={<KeyboardIcon size={20} />}>
          <RadioGroup
            labelId={ids.voice}
            describedBy={ids.voiceHelp}
            value={settings.speechEngine}
            options={speechOptions}
            onChange={onSpeechEngineChange}
            layout="segmented"
          />
          <div id={ids.voiceHelp} className="text-fg-secondary mt-3 text-base">
            <p>
              {isWispr
                ? 'Wispr Flow: hold your Wispr hotkey (Fn) and speak — it types into the Ask field.'
                : 'Web Speech: the browser listens through your microphone.'}
            </p>
            {!settings.webSpeechSupported && (
              <p className="mt-2">Web Speech is not supported in this browser.</p>
            )}
          </div>
        </Section>

        <Section title="Listening" titleId={ids.listening} icon={<MicIcon size={20} />}>
          <button
            type="button"
            role="switch"
            aria-checked={settings.handsFree}
            aria-labelledby={ids.handsFree}
            aria-describedby={ids.handsFreeHelp}
            onClick={() => {
              onHandsFreeChange(!settings.handsFree);
            }}
            className="bg-surface-2 border-line hover:border-line-strong flex min-h-14 w-full items-center justify-between gap-4 rounded-lg border px-4 py-3 text-left"
          >
            <span className="flex min-w-0 flex-col">
              <span id={ids.handsFree} className="text-fg text-base font-semibold">
                Hands-free listening
              </span>
              <span id={ids.handsFreeHelp} className="text-fg-secondary text-base">
                Off = tap Ask to speak (most reliable on phones)
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-fg text-sm font-semibold" aria-hidden="true">
                {settings.handsFree ? 'On' : 'Off'}
              </span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-8 w-[52px] items-center rounded-full border-2 motion-safe:transition-colors ${
                  settings.handsFree ? 'bg-accent border-accent' : 'bg-surface-3 border-line-strong'
                }`}
              >
                <span
                  className={`absolute top-1/2 left-[2px] size-6 -translate-y-1/2 rounded-full shadow-e1 motion-safe:transition-transform motion-safe:duration-[var(--dv-dur)] ${
                    settings.handsFree
                      ? 'bg-on-accent translate-x-5'
                      : 'bg-fg-secondary translate-x-0'
                  }`}
                />
              </span>
            </span>
          </button>
        </Section>

        <Section title="Voice language" titleId={ids.language} icon={<WaveformIcon size={20} />}>
          <RadioGroup
            labelId={ids.language}
            value={settings.voiceLanguage}
            options={LANGUAGE_OPTIONS}
            onChange={onVoiceLanguageChange}
            layout="list"
          />
        </Section>

        <Section title="Display" titleId={ids.display} icon={<EyeIcon size={20} />}>
          <div className="flex flex-col gap-4">
            <div>
              <p id={ids.theme} className="text-fg mb-2 text-base font-semibold">
                Theme
              </p>
              <RadioGroup
                labelId={ids.theme}
                value={settings.theme}
                options={THEME_OPTIONS}
                onChange={onThemeChange}
                layout="segmented"
              />
            </div>
            <div>
              <p id={ids.contrast} className="text-fg mb-2 text-base font-semibold">
                Contrast
              </p>
              <RadioGroup
                labelId={ids.contrast}
                value={settings.contrast}
                options={CONTRAST_OPTIONS}
                onChange={onContrastChange}
                layout="segmented"
              />
            </div>
          </div>
        </Section>
      </div>
    </Sheet>
  );
}
