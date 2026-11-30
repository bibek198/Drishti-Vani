import type {
  InputMethod,
  LanguageTag,
  MicStatus,
  ResolutionPath,
  SpatialSector,
  SpeechSourceType,
  SystemState,
} from '../contracts';
import type { SpeechMode } from '../engine/runtime';
import type { ContrastPreference, ThemePreference } from './hooks/usePreferences';
import type { InitErrorCode } from './state/appState';

/** A compact, dismissible status issue shown in the StatusBanner (never colour alone). */
export interface StatusIssue {
  id: 'camera' | 'mic' | 'offline' | 'cloud-key' | 'audio-locked';
  tone: 'danger' | 'warning' | 'info';
  title: string;
  detail: string;
  /** Primary action, e.g. Retry camera. */
  action?: { label: string; onClick: () => void };
  /** Secondary action, e.g. Continue with test bench. */
  secondary?: { label: string; onClick: () => void };
  dismissible: boolean;
}

export interface ToastMessage {
  id: number;
  tone: 'info' | 'warning' | 'danger' | 'success';
  text: string;
}

/** Everything the answer hero needs to render its state. */
export interface AnswerView {
  systemState: SystemState;
  query: string;
  response: string;
  /** Live words while the user is speaking / Wispr Flow is typing. */
  interim: string;
  /** Utterance the gate dropped ("didn't catch a question"); null if none pending. */
  rejected: { transcript: string; reason: string } | null;
  pendingTranscript: string | null;
  latencyMs: number;
  path: ResolutionPath;
  cloudError: string | null;
  cloudConfigured: boolean;
  online: boolean;
  curtainEnabled: boolean;
  source: SpeechSourceType | null;
  inputMethod: InputMethod | null;
  speechEngine: SpeechMode;
  mic: MicStatus;
  handsFree: boolean;
  audioUnlocked: boolean;
  initError: InitErrorCode | null;
  hazardWarning: string | null;
}

export interface SettingsView {
  speechEngine: SpeechMode;
  webSpeechSupported: boolean;
  voiceLanguage: LanguageTag;
  handsFree: boolean;
  theme: ThemePreference;
  contrast: ContrastPreference;
}

export interface SettingsActions {
  onSpeechEngineChange: (mode: SpeechMode) => void;
  onVoiceLanguageChange: (language: LanguageTag) => void;
  onHandsFreeChange: (handsFree: boolean) => void;
  onThemeChange: (theme: ThemePreference) => void;
  onContrastChange: (contrast: ContrastPreference) => void;
}

export type ZoneActivity = Readonly<Record<SpatialSector, boolean>>;
