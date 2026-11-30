import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { LanguageTag } from '../../contracts';
import type { SpeechMode } from '../../engine/runtime';
import type { ContrastPreference } from '../hooks/usePreferences';
import type { SettingsActions, SettingsView } from '../types';
import { Sheet } from './Sheet';

export interface SettingsSheetProps extends SettingsActions {
  open: boolean;
  onClose: () => void;
  settings: SettingsView;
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

const LANGUAGE_OPTIONS: readonly Option<LanguageTag>[] = [
  { value: 'hi-IN', label: 'Hindi', hint: <span lang="hi">हिन्दी</span> },
  { value: 'gu-IN', label: 'Gujarati', hint: <span lang="gu">ગુજરાતી</span> },
  { value: 'en-IN', label: 'English', hint: '+ Hinglish' },
];

/** Settings: voice input, listening, voice language and contrast. */
export function SettingsSheet({
  open,
  onClose,
  settings,
  onSpeechEngineChange,
  onVoiceLanguageChange,
  onHandsFreeChange,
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
      <div className="flex flex-col gap-6 pt-1">
        <Section title="VOICE INPUT" titleId={ids.voice}>
          <Segmented
            labelId={ids.voice}
            describedBy={ids.voiceHelp}
            value={settings.speechEngine}
            options={speechOptions}
            onChange={onSpeechEngineChange}
          />
          <div id={ids.voiceHelp} className="px-1 text-[14px] text-ink-2">
            <p className="m-0">
              {isWispr
                ? 'Hold your Wispr hotkey (Fn) and speak — it types into the Ask field.'
                : 'The browser listens through your microphone.'}
            </p>
            {!settings.webSpeechSupported && (
              <p className="m-0 mt-1">Web Speech is not supported in this browser.</p>
            )}
          </div>
        </Section>

        <Section title="LISTENING" titleId={ids.listening}>
          <button
            type="button"
            role="switch"
            aria-checked={settings.handsFree}
            aria-labelledby={ids.handsFree}
            aria-describedby={ids.handsFreeHelp}
            onClick={() => {
              onHandsFreeChange(!settings.handsFree);
            }}
            className="flex min-h-12 w-full items-center justify-between gap-4 rounded-[20px] border-0 bg-transparent p-0 text-left"
          >
            <span className="flex min-w-0 flex-col gap-1">
              <span
                id={ids.handsFree}
                className="font-mono text-[12px] font-bold tracking-[1.5px] text-ink"
              >
                HANDS-FREE
              </span>
              <span id={ids.handsFreeHelp} className="text-[14px] text-ink-2">
                Off = tap Ask to speak, most reliable on phones
              </span>
            </span>
            <span
              aria-hidden="true"
              className={`dv-recess dv-t box-border flex h-[34px] w-[60px] shrink-0 items-center rounded-full p-1 ${
                settings.handsFree ? 'justify-end bg-ink!' : 'justify-start'
              }`}
            >
              <span className="dv-disc size-[26px] rounded-full" />
            </span>
          </button>
        </Section>

        <Section title="VOICE LANGUAGE" titleId={ids.language}>
          <Segmented
            labelId={ids.language}
            value={settings.voiceLanguage}
            options={LANGUAGE_OPTIONS}
            onChange={onVoiceLanguageChange}
          />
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
      </div>
    </Sheet>
  );
}
