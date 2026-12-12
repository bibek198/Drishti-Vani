import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { isLanguageTag, LANGUAGE_INFO, LANGUAGE_TAGS } from '../../engine/audio/language';
import type { SpeechMode } from '../../engine/runtime';
import type { ContrastPreference } from '../hooks/usePreferences';
import type { SettingsActions, SettingsView } from '../types';
import { Sheet } from './Sheet';

export interface SettingsSheetProps extends SettingsActions {
  open: boolean;
  onClose: () => void;
  settings: SettingsView;
  /** Extra sections rendered at the end (Settings → Privacy). */
  extra?: ReactNode;
}

interface Option<T extends string> {
  value: T;
  label: ReactNode;
  /** Secondary line (e.g. native script) shown under the label. */
  hint?: ReactNode;
  disabled?: boolean;
}

interface SegmentedProps<T extends string> {
  labelId: string;
  describedBy?: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
}

/**
 * Recessed segmented control with WAI-ARIA radio semantics: one tab stop, arrow keys move
 * and select. Selected segment = raised (dv-on) + ink text; never colour alone.
 */
function Segmented<T extends string>({
  labelId,
  describedBy,
  value,
  options,
  onChange,
}: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.filter((o) => !o.disabled);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key) || enabled.length === 0) return;
    e.preventDefault();
    const idx = enabled.findIndex((o) => o.value === value);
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

  const hasHints = options.some((o) => o.hint);

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      className={`dv-recess grid auto-cols-fr grid-flow-col gap-0.5 p-1 ${
        hasHints ? 'rounded-[24px]' : 'rounded-full'
      }`}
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
            onKeyDown={onKeyDown}
            className={`dv-t flex min-w-0 flex-col items-center justify-center gap-0.5 border-0 bg-transparent px-2 text-center disabled:cursor-not-allowed ${
              hasHints ? 'min-h-14 rounded-[20px] py-1.5' : 'min-h-11 rounded-full'
            } ${selected ? 'dv-on text-ink' : 'text-ink-2'}`}
          >
            <span className="font-mono text-[12px] tracking-[1.5px] uppercase">{option.label}</span>
            {option.hint && (
              <span className="font-sans text-[14px] leading-tight">{option.hint}</span>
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
  children,
}: {
  title: string;
  titleId: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2.5">
      <h3
        id={titleId}
        className="m-0 px-1 font-mono text-[11px] font-normal tracking-[2px] text-ink-2"
      >
        {title}
      </h3>
      <div className="dv-card flex flex-col gap-3 rounded-[24px] p-4">{children}</div>
    </section>
  );
}

const CONTRAST_OPTIONS: readonly Option<ContrastPreference>[] = [
  { value: 'system', label: 'System' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Standard' },
];

const LANGUAGE_SELECT =
  'dv-recess text-ink min-h-12 w-full cursor-pointer appearance-none rounded-full border-0 px-5 font-mono text-[13px] tracking-[1px]';

/** Settings: voice input (Wispr Flow), reply language and contrast. */
export function SettingsSheet({
  open,
  onClose,
  settings,
  extra,
  onSpeechEngineChange,
  onVoiceLanguageChange,
  onContrastChange,
}: SettingsSheetProps) {
  const uid = useId();
  const ids = {
    voice: `${uid}-voice`,
    voiceHelp: `${uid}-voice-help`,
    language: `${uid}-language`,
    languageHelp: `${uid}-language-help`,
    display: `${uid}-display`,
    contrast: `${uid}-contrast`,
  };

  const mobile = settings.speechEngine === 'WISPR_FLOW_MOBILE';
  const speechOptions: readonly Option<SpeechMode>[] = [
    { value: 'WISPR_FLOW_DESKTOP', label: 'Desktop', hint: 'hotkey' },
    { value: 'WISPR_FLOW_MOBILE', label: 'Phone', hint: 'bubble' },
  ];

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Settings"
      description="Voice, language and display"
      id="settings-sheet"
    >
      <div className="flex flex-col gap-6 pt-1">
        <Section title="VOICE INPUT: WISPR FLOW (REQUIRED)" titleId={ids.voice}>
          <Segmented
            labelId={ids.voice}
            describedBy={ids.voiceHelp}
            value={settings.speechEngine}
            options={speechOptions}
            onChange={onSpeechEngineChange}
          />
          <div id={ids.voiceHelp} className="px-1 text-[14px] text-ink-2">
            <p className="m-0">
              {mobile
                ? 'Press Ask (or the volume button three times in the Android app), then speak through the Wispr Flow bubble.'
                : 'Press Ask (or Alt+A), then hold your Wispr Flow hotkey and speak.'}
            </p>
            <p className="m-0 mt-1">
              Wispr Flow is the only voice input; there is no other speech recognition.
            </p>
          </div>
        </Section>

        <Section title="REPLY LANGUAGE" titleId={ids.language}>
          <select
            aria-labelledby={ids.language}
            aria-describedby={ids.languageHelp}
            value={settings.voiceLanguage}
            onChange={(event) => {
              const value = event.target.value;
              if (isLanguageTag(value)) onVoiceLanguageChange(value);
            }}
            className={LANGUAGE_SELECT}
          >
            {LANGUAGE_TAGS.map((tag) => (
              <option key={tag} value={tag}>
                {LANGUAGE_INFO[tag].name} · {LANGUAGE_INFO[tag].nativeName}
              </option>
            ))}
          </select>
          <p id={ids.languageHelp} className="m-0 px-1 text-[14px] text-ink-2">
            Answers follow the language you speak; this sets cues and alerts.
          </p>
        </Section>

        <Section title="DISPLAY" titleId={ids.display}>
          <p
            id={ids.contrast}
            className="m-0 px-1 font-mono text-[12px] font-bold tracking-[1.5px] text-ink"
          >
            CONTRAST
          </p>
          <Segmented
            labelId={ids.contrast}
            value={settings.contrast}
            options={CONTRAST_OPTIONS}
            onChange={onContrastChange}
          />
        </Section>
        {extra}
      </div>
    </Sheet>
  );
}
