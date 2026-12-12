import type { LanguageTag, SimulatorActionId, SimulatorTriggerAction } from '../../contracts';

export type SimulatorBadge = 'EDGE' | 'CLOUD' | 'VOICE' | 'SAFETY';

export interface SimulatorButton {
  actionId: SimulatorActionId;
  /** Short pipeline tag shown on the tile (design: outlined mono pill). */
  badge: SimulatorBadge;
  /** Mono sub-line naming what the tile exercises. */
  description: string;
  tone: 'default' | 'danger';
  wide?: boolean;
  /** Needs the Gemini key and a network connection. */
  cloud?: boolean;
}

/** Tile order follows the design: edge queries, cloud reads, voice command, then hazard. */
export const SIMULATOR_BUTTONS: readonly SimulatorButton[] = [
  { actionId: 'TRIGGER_FIND_BOTTLE', badge: 'EDGE', description: 'OBJECT FIND', tone: 'default' },
  {
    actionId: 'TRIGGER_CLEARANCE_CHECK',
    badge: 'EDGE',
    description: 'CLEARANCE CHECK',
    tone: 'default',
  },
  {
    actionId: 'TRIGGER_SCENE_SUMMARY',
    badge: 'EDGE',
    description: 'SCENE SUMMARY',
    tone: 'default',
  },
  {
    actionId: 'TRIGGER_CURRENCY_CHECK',
    badge: 'CLOUD',
    description: 'GEMINI CURRENCY',
    tone: 'default',
    cloud: true,
  },
  {
    actionId: 'TRIGGER_MEDICINE_OCR',
    badge: 'CLOUD',
    description: 'GEMINI OCR',
    tone: 'default',
    cloud: true,
  },
  {
    actionId: 'TRIGGER_PRIVACY_TOGGLE',
    badge: 'VOICE',
    description: 'VOICE COMMAND PATH',
    tone: 'default',
  },
  {
    actionId: 'TRIGGER_EMERGENCY_SIM',
    badge: 'SAFETY',
    description: '1 KHZ · ALERT · HAPTICS',
    tone: 'danger',
    wide: true,
  },
];

/** Romanized test phrases; languages without one fall back to English. */
type Transcripts = Readonly<Partial<Record<LanguageTag, string>> & { 'en-IN': string }>;

const pick = (t: Transcripts, language: LanguageTag): string => t[language] ?? t['en-IN'];

const QUERY_TRANSCRIPTS: Readonly<
  Record<
    Exclude<SimulatorActionId, 'TRIGGER_PRIVACY_TOGGLE' | 'TRIGGER_EMERGENCY_SIM'>,
    Transcripts
  >
> = {
  TRIGGER_FIND_BOTTLE: {
    'hi-IN': 'Bottle kahan hai?',
    'gu-IN': 'Bottle kyan che?',
    'en-IN': 'Where is my bottle?',
  },
  TRIGGER_CLEARANCE_CHECK: {
    'hi-IN': 'Rasta saaf hai?',
    'gu-IN': 'Aagal rasto saaf che?',
    'en-IN': 'Is the path clear?',
  },
  TRIGGER_SCENE_SUMMARY: {
    'hi-IN': 'Samne kya hai?',
    'gu-IN': 'Aagal su che?',
    'en-IN': 'What is in front of me?',
  },
  TRIGGER_CURRENCY_CHECK: {
    'hi-IN': 'Yeh note kitne ka hai?',
    'gu-IN': 'Aa ketla no note che?',
    'en-IN': 'What is this note?',
  },
  TRIGGER_MEDICINE_OCR: {
    'hi-IN': 'Dawa ka naam padho',
    'gu-IN': 'Dawa nu naam su che?',
    'en-IN': 'Read this medicine name',
  },
};

const PRIVACY_ON: Transcripts = {
  'hi-IN': 'Parda lagao',
  'gu-IN': 'Parda lagavo',
  'en-IN': 'Privacy on',
};
const PRIVACY_OFF: Transcripts = {
  'hi-IN': 'Parda hatao',
  'gu-IN': 'Parda hatavo',
  'en-IN': 'Privacy off',
};

/**
 * Builds the schema §6.2 trigger for a button in the selected language. Privacy reflects the
 * current curtain state so the button always issues the command that makes sense next.
 */
export function buildSimulatorAction(
  actionId: SimulatorActionId,
  language: LanguageTag,
  curtainEnabled: boolean,
): SimulatorTriggerAction {
  switch (actionId) {
    case 'TRIGGER_EMERGENCY_SIM':
      return {
        actionId,
        label: 'Simulate hazard (looming)',
        simulatedTranscript: '',
        targetLanguage: language,
        associatedIntent: 'UNKNOWN_FALLBACK',
        mockDataPayload: { mockLabel: 'car', mockSector: 'CENTER', mockProximity: 'MID' },
      };
    case 'TRIGGER_PRIVACY_TOGGLE': {
      const transcript = pick(curtainEnabled ? PRIVACY_OFF : PRIVACY_ON, language);
      return {
        actionId,
        label: transcript,
        simulatedTranscript: transcript,
        targetLanguage: language,
        associatedIntent: 'PRIVACY_TOGGLE',
      };
    }
    default: {
      const transcript = pick(QUERY_TRANSCRIPTS[actionId], language);
      const intent =
        actionId === 'TRIGGER_FIND_BOTTLE'
          ? 'FIND_OBJECT'
          : actionId === 'TRIGGER_CLEARANCE_CHECK'
            ? 'CLEARANCE_CHECK'
            : actionId === 'TRIGGER_SCENE_SUMMARY'
              ? 'SCENE_SUMMARY'
              : 'IDENTIFY_ITEM';
      return {
        actionId,
        label: transcript,
        simulatedTranscript: transcript,
        targetLanguage: language,
        associatedIntent: intent,
      };
    }
  }
}
