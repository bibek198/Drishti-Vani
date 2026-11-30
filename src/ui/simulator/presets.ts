import type { LanguageTag, SimulatorActionId, SimulatorTriggerAction } from '../../contracts';

export type SimulatorBadge = 'On-device' | 'Cloud' | 'Voice command' | 'Safety';

export interface SimulatorButton {
  actionId: SimulatorActionId;
  /** Short pipeline badge shown on the tile. */
  badge: SimulatorBadge;
  /** One-line description of what the tile exercises. */
  description: string;
  tone: 'default' | 'danger';
  wide?: boolean;
  /** Needs the Gemini key and a network connection. */
  cloud?: boolean;
}

export const SIMULATOR_BUTTONS: readonly SimulatorButton[] = [
  {
    actionId: 'TRIGGER_SCENE_SUMMARY',
    badge: 'On-device',
    description: 'Describes what the camera sees',
    tone: 'default',
  },
  {
    actionId: 'TRIGGER_FIND_BOTTLE',
    badge: 'On-device',
    description: 'Finds an object and says where it is',
    tone: 'default',
  },
  {
    actionId: 'TRIGGER_CLEARANCE_CHECK',
    badge: 'On-device',
    description: 'Checks the path ahead for obstacles',
    tone: 'default',
  },
  {
    actionId: 'TRIGGER_PRIVACY_TOGGLE',
    badge: 'Voice command',
    description: 'Hides or shows the camera by voice',
    tone: 'default',
  },
  {
    actionId: 'TRIGGER_CURRENCY_CHECK',
    badge: 'Cloud',
    description: 'Gemini reads the banknote value',
    tone: 'default',
    cloud: true,
  },
  {
    actionId: 'TRIGGER_MEDICINE_OCR',
    badge: 'Cloud',
    description: 'Gemini reads the medicine label',
    tone: 'default',
    cloud: true,
  },
  {
    actionId: 'TRIGGER_EMERGENCY_SIM',
    badge: 'Safety',
    description: 'Runs the real alert on the detected vehicle (880 Hz tone + voice + haptics)',
    tone: 'danger',
    wide: true,
  },
];

type Transcripts = Readonly<Record<LanguageTag, string>>;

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
      const transcript = (curtainEnabled ? PRIVACY_OFF : PRIVACY_ON)[language];
      return {
        actionId,
        label: transcript,
        simulatedTranscript: transcript,
        targetLanguage: language,
        associatedIntent: 'PRIVACY_TOGGLE',
      };
    }
    default: {
      const transcript = QUERY_TRANSCRIPTS[actionId][language];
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
