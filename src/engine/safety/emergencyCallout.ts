import { DRISHTI_CONFIG, isThreatClass } from '../../config/constants';
import type {
  DetectedObjectRecord,
  DrishtiEventBus,
  EmergencyHazardState,
  HazardDirection,
  HazardKind,
  HazardTier,
  LanguageTag,
} from '../../contracts';
import type { EmergencyPlaybackOptions, SpeakOutcome } from '../audio/acousticMutex';
import { nativeStepsPhrase } from '../audio/phraseKit';
import { countWords } from '../audio/brevity';
import type { EgoMotionProvider } from '../sensors/egoMotion';
import { spokenLabel } from '../vision/labels';
import { depthKindForLabel, type DepthHazardKind } from '../vision/depth/types';
import { HazardEngine, type HazardDecision } from './hazardEngine';

// ───────────────────────────── alert phrasing ─────────────────────────────

type PerLang<T> = Readonly<Record<LanguageTag, T>>;

/** "From the left" etc. Hindi uses "se", Gujarati "thi". */
const FROM_DIR: PerLang<Readonly<Record<HazardDirection, string>>> = {
  'hi-IN': { LEFT: 'Baayein', RIGHT: 'Daayein', AHEAD: 'Saamne' },
  'gu-IN': { LEFT: 'Daabi', RIGHT: 'Jamni', AHEAD: 'Saame' },
  'mr-IN': { LEFT: 'डावीकडे', RIGHT: 'उजवीकडे', AHEAD: 'समोर' },
  'ta-IN': { LEFT: 'இடதுபுறம்', RIGHT: 'வலதுபுறம்', AHEAD: 'முன்னால்' },
  'te-IN': { LEFT: 'ఎడమ వైపు', RIGHT: 'కుడి వైపు', AHEAD: 'ముందు' },
  'bn-IN': { LEFT: 'বাঁদিকে', RIGHT: 'ডানদিকে', AHEAD: 'সামনে' },
  'kn-IN': { LEFT: 'ಎಡಕ್ಕೆ', RIGHT: 'ಬಲಕ್ಕೆ', AHEAD: 'ಮುಂದೆ' },
  'ml-IN': { LEFT: 'ഇടതുവശത്ത്', RIGHT: 'വലതുവശത്ത്', AHEAD: 'മുന്നിൽ' },
  'pa-IN': { LEFT: 'ਖੱਬੇ', RIGHT: 'ਸੱਜੇ', AHEAD: 'ਸਾਹਮਣੇ' },
  'en-IN': { LEFT: 'left', RIGHT: 'right', AHEAD: 'ahead' },
};

/**
 * Native-script alert grammar (≤ 5 words): `stop`/`careful` heads, the ablative "from the
 * left" for moving hazards, and the step unit. hi/gu/en keep their v1 code paths below.
 * TODO(native-review): urgency and register of every head word; ta "நில்லுங்கள்!" may be
 * too long/formal for a danger shout (colloquial "நில்லுங்க!"), ml/kn ablatives.
 */
interface NativeAlertGrammar {
  stop: string;
  careful: string;
  from: Readonly<Record<HazardDirection, string>>;
}
type NativeLang = 'mr-IN' | 'ta-IN' | 'te-IN' | 'bn-IN' | 'kn-IN' | 'ml-IN' | 'pa-IN';

const NATIVE_ALERT: Readonly<Record<NativeLang, NativeAlertGrammar>> = {
  'mr-IN': {
    stop: 'थांबा!',
    careful: 'सावध!',
    from: { LEFT: 'डावीकडून', RIGHT: 'उजवीकडून', AHEAD: 'समोरून' },
  },
  'ta-IN': {
    stop: 'நில்லுங்கள்!',
    careful: 'கவனம்!',
    from: { LEFT: 'இடதுபுறமிருந்து', RIGHT: 'வலதுபுறமிருந்து', AHEAD: 'முன்னாலிருந்து' },
  },
  'te-IN': {
    stop: 'ఆగండి!',
    careful: 'జాగ్రత్త!',
    from: { LEFT: 'ఎడమ నుంచి', RIGHT: 'కుడి నుంచి', AHEAD: 'ముందు నుంచి' },
  },
  'bn-IN': {
    stop: 'থামুন!',
    careful: 'সাবধান!',
    from: { LEFT: 'বাঁদিক থেকে', RIGHT: 'ডানদিক থেকে', AHEAD: 'সামনে থেকে' },
  },
  'kn-IN': {
    stop: 'ನಿಲ್ಲಿ!',
    careful: 'ಎಚ್ಚರ!',
    from: { LEFT: 'ಎಡದಿಂದ', RIGHT: 'ಬಲದಿಂದ', AHEAD: 'ಮುಂದಿನಿಂದ' },
  },
  'ml-IN': {
    stop: 'നിൽക്കൂ!',
    careful: 'ശ്രദ്ധിക്കൂ!',
    from: { LEFT: 'ഇടത്തുനിന്ന്', RIGHT: 'വലത്തുനിന്ന്', AHEAD: 'മുന്നിൽനിന്ന്' },
  },
  'pa-IN': {
    stop: 'ਰੁਕੋ!',
    careful: 'ਸਾਵਧਾਨ!',
    from: { LEFT: 'ਖੱਬਿਓਂ', RIGHT: 'ਸੱਜਿਓਂ', AHEAD: 'ਸਾਹਮਣਿਓਂ' },
  },
};

function isNativeLang(language: LanguageTag): language is NativeLang {
  return language in NATIVE_ALERT;
}

const NUMBER_WORDS: Readonly<Record<'hi-IN' | 'gu-IN', readonly string[]>> = {
  'hi-IN': ['', 'ek', 'do', 'teen', 'chaar', 'paanch', 'chhah', 'saat', 'aath', 'nau'],
  'gu-IN': ['', 'ek', 'be', 'tran', 'chaar', 'paanch', 'chha', 'saat', 'aath', 'nav'],
};

/**
 * Depth-map hazards (no detector class to name): drop-offs and obstacles, ≤ 5 words each.
 * Only Hindi, Gujarati and English are written; any other language falls back to en-IN.
 * `{steps}` is replaced by the distance in steps ("teen kadam", "3 steps").
 */
export type DepthPhrase = Partial<Record<LanguageTag, string>> & { 'en-IN': string };

export const DEPTH_ALERT_PHRASES: Readonly<
  Record<DepthHazardKind, Readonly<Record<HazardTier, DepthPhrase>>>
> = {
  DROP_OFF: {
    DANGER: {
      'hi-IN': 'Ruko! Aage seedhi neeche!',
      'gu-IN': 'Ubha raho! Aagal pagathiya neeche!',
      'en-IN': 'Stop! Step down ahead!',
    },
    CAUTION: {
      'hi-IN': 'Dhyaan! Aage seedhi neeche.',
      'gu-IN': 'Dhyaan! Aagal pagathiya neeche.',
      'en-IN': 'Careful! Step down ahead.',
    },
  },
  HEAD_HEIGHT: {
    DANGER: {
      'hi-IN': 'Sir neeche karo, saamne daal!',
      'gu-IN': 'Maathu namaavo, saame daal!',
      'en-IN': 'Duck! Low branch ahead!',
    },
    CAUTION: {
      'hi-IN': 'Dhyaan! Saamne oopar rukaavat.',
      'gu-IN': 'Dhyaan! Saame upar adchan.',
      'en-IN': 'Careful! Head-height obstacle ahead.',
    },
  },
  OBSTACLE: {
    DANGER: {
      'hi-IN': 'Ruko! Saamne rukaavat!',
      'gu-IN': 'Ubha raho! Saame adchan!',
      'en-IN': 'Stop! Obstacle ahead!',
    },
    CAUTION: {
      'hi-IN': 'Saamne rukaavat, {steps}.',
      'gu-IN': 'Saame adchan, {steps}.',
      'en-IN': 'Obstacle ahead, {steps}.',
    },
  },
};

/** The ≤ 5-word alert for a depth-map hazard, in `language` (en-IN when not written). */
export function composeDepthAlertText(
  kind: DepthHazardKind,
  tier: HazardTier,
  steps: number,
  language: LanguageTag,
): string {
  const table = DEPTH_ALERT_PHRASES[kind][tier];
  const own = table[language];
  const lang: LanguageTag = own === undefined ? 'en-IN' : language;
  const phrase = own ?? table['en-IN'];
  return phrase.includes('{steps}') ? phrase.replace('{steps}', stepsPhrase(steps, lang)) : phrase;
}

/** What the phrase needs to know about the hazard. */
export interface AlertSubject {
  tier: HazardTier;
  kind: HazardKind;
  label: string;
  direction: HazardDirection;
  steps: number;
  /** Ground drop-off within 1.5 m. */
  reason?: string | null;
}

/** Alert-form class name (≤ 2 words), from the shared spoken-name table in vision/labels. */
export function spokenClass(label: string, language: LanguageTag): string {
  return spokenLabel(label, language, 'alert');
}

const capitalize = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1);

function stepsPhrase(steps: number, language: LanguageTag): string {
  const n = Math.max(1, Math.round(steps));
  if (language === 'hi-IN') return `${NUMBER_WORDS['hi-IN'][n] ?? String(n)} kadam`;
  if (language === 'gu-IN') return `${NUMBER_WORDS['gu-IN'][n] ?? String(n)} pagla`;
  if (language === 'en-IN') return `${n} ${n === 1 ? 'step' : 'steps'}`;
  return nativeStepsPhrase(n, language);
}

/**
 * Builds the ≤ 5-word alert, with direction and class, in the user's language:
 *   DANGER   "Ruko! Daayein se auto!"   "Ubha raho! Daabi thi bike!"   "Stop! Car from left!"
 *   CAUTION  "Dhyaan! Saamne se bus."   "Careful! Bus ahead."
 *   OBSTACLE "Khamba saamne, teen kadam."   "Pole ahead, 3 steps."  (never "approaching")
 */
export function composeAlertText(subject: AlertSubject, language: LanguageTag): string {
  const depthKind = depthKindForLabel(subject.label);
  if (depthKind) return composeDepthAlertText(depthKind, subject.tier, subject.steps, language);
  const cls = spokenClass(subject.label, language);
  const dir = FROM_DIR[language][subject.direction];
  const ahead = subject.direction === 'AHEAD';

  if (isNativeLang(language)) {
    // Native script: no capitalisation; "thing at-dir, steps" / "Stop! at-dir thing!" /
    // "Stop! from-dir thing!", the same shapes as the Hindi alerts.
    const g = NATIVE_ALERT[language];
    if (
      subject.kind === 'OBSTACLE' ||
      (subject.kind === 'GROUND' && subject.reason !== 'DROP_OFF')
    ) {
      return `${cls} ${dir}, ${stepsPhrase(subject.steps, language)}.`;
    }
    if (subject.kind === 'GROUND') return `${g.stop} ${dir} ${cls}!`;
    return subject.tier === 'DANGER'
      ? `${g.stop} ${g.from[subject.direction]} ${cls}!`
      : `${g.careful} ${g.from[subject.direction]} ${cls}.`;
  }

  const isStaticThing =
    subject.kind === 'OBSTACLE' || (subject.kind === 'GROUND' && subject.reason !== 'DROP_OFF');
  if (isStaticThing) {
    const where = language === 'en-IN' ? dir : dir.toLowerCase();
    return `${capitalize(cls)} ${where}, ${stepsPhrase(subject.steps, language)}.`;
  }

  if (subject.kind === 'GROUND') {
    // Drop-off: no "from", it is not moving.
    if (language === 'hi-IN') return `Ruko! ${dir} ${cls}!`;
    if (language === 'gu-IN') return `Ubha raho! ${dir} ${cls}!`;
    return ahead ? `Stop! ${capitalize(cls)} ahead!` : `Stop! ${capitalize(cls)} on ${dir}!`;
  }

  const danger = subject.tier === 'DANGER';
  if (language === 'hi-IN') {
    return danger ? `Ruko! ${dir} se ${cls}!` : `Dhyaan! ${dir} se ${cls}.`;
  }
  if (language === 'gu-IN') {
    return danger ? `Ubha raho! ${dir} thi ${cls}!` : `Dhyaan! ${dir} thi ${cls}.`;
  }
  const head = danger ? 'Stop!' : 'Careful!';
  const end = danger ? '!' : '.';
  return ahead
    ? `${head} ${capitalize(cls)} ahead${end}`
    : `${head} ${capitalize(cls)} from ${dir}${end}`;
}

// ───────────────────────────── call-out system ─────────────────────────────

/** The only audio capability the call-out system needs (satisfied by AudioMutexEngine). */
export interface EmergencyAudioSink {
  playEmergency(
    alertText: string,
    language: LanguageTag,
    options?: EmergencyPlaybackOptions,
  ): Promise<SpeakOutcome>;
}

export interface EmergencyCalloutOptions {
  bus: DrishtiEventBus;
  audio: EmergencyAudioSink;
  /** Language of the most recent user query; alerts follow the user's language. */
  getLanguage: () => LanguageTag;
  /** Walking state / speed (IMU). Without it, ego-motion is UNKNOWN (no compensation). */
  ego?: EgoMotionProvider;
  vibrate?: (pattern: readonly number[]) => void;
  engine?: HazardEngine;
  now?: () => number;
}

function defaultVibrate(pattern: readonly number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate([...pattern]);
  }
}

/**
 * Breaks silence only for verified hazards. On each `vision:frame` it runs the hazard engine
 * (TTC + persistence + corridor + ego-motion + per-track cooldown); on a decision it (in
 * this order, all synchronous):
 *   1. hands the mutex the tier earcon, panned to the hazard side, + ≤ 5-word alert
 *   2. fires the vibration pattern (strong for DANGER, light for CAUTION)
 *   3. emits `hazard:looming` (UI flips to STATE_EMERGENCY)
 * then holds the 3,000 ms cooldown and emits the cleared state when it expires.
 */
export class EmergencyCalloutSystem {
  private readonly opts: EmergencyCalloutOptions;
  private readonly engine: HazardEngine;
  private readonly now: () => number;
  private readonly vibrate: (pattern: readonly number[]) => void;
  private unsubscribe: (() => void) | null = null;
  private clearTimer: number | null = null;
  private enabled = true;

  constructor(options: EmergencyCalloutOptions) {
    this.opts = options;
    this.engine = options.engine ?? new HazardEngine(options.ego ? { ego: options.ego } : {});
    if (options.engine && options.ego) this.engine.setEgoMotion(options.ego);
    this.now = options.now ?? (() => Date.now());
    this.vibrate = options.vibrate ?? defaultVibrate;
  }

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.opts.bus.on('vision:frame', (frame) => {
      this.onFrame(frame.detections, frame.timestamp);
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.clearCooldownTimer();
  }

  /** Privacy curtain: vision is blind, so stop evaluating and drop all kinematics. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }

  getState(): EmergencyHazardState {
    return this.engine.getState(this.now());
  }

  /** Evaluates one frame of tracked detections. Returns true if an alert fired. */
  onFrame(detections: readonly DetectedObjectRecord[], timestamp: number): boolean {
    if (!this.enabled) return false;
    const decision = this.engine.evaluateFrame(detections, timestamp);
    if (!decision) return false;
    this.dispatch(decision);
    return true;
  }

  /**
   * Evaluator "hazard check" button: only works on a REAL detected vehicle. Fires a DANGER
   * alert on that track (so the HUD highlights the actual box). Returns false, and does
   * nothing, if the record is not a whitelisted vehicle, the system is disabled (privacy
   * curtain) or an alert fired in the last 3,000 ms.
   */
  checkDetectedVehicle(record: DetectedObjectRecord): boolean {
    const now = this.now();
    if (!this.enabled || !isThreatClass(record.label)) return false;
    if (this.engine.isCooldownActive(now)) return false;
    this.dispatch(this.engine.forceDecision(record, 'DANGER'));
    return true;
  }

  reset(): void {
    const wasActive = this.engine.getState(this.now()).isHazardActive;
    this.clearCooldownTimer();
    this.engine.reset();
    if (wasActive) this.opts.bus.emit('hazard:looming', this.engine.getState(this.now()));
  }

  // ───────────────────────────── internals ─────────────────────────────

  private dispatch(decision: HazardDecision): void {
    const now = this.now();
    const language = this.opts.getLanguage();
    const { assessment } = decision;
    const warning = composeAlertText(assessment, language);
    if (countWords(warning) > DRISHTI_CONFIG.EMERGENCY.MAX_ALERT_WORDS) {
      throw new Error(`Emergency alert exceeds word cap: "${warning}"`);
    }

    void this.opts.audio.playEmergency(warning, language, {
      tier: assessment.tier,
      pan: assessment.pan,
    });
    this.vibrate(
      assessment.tier === 'DANGER'
        ? DRISHTI_CONFIG.HAPTICS.EMERGENCY_ALARM
        : DRISHTI_CONFIG.EMERGENCY.CAUTION_VIBRATION,
    );
    const state = this.engine.latch(decision, warning, now);
    this.opts.bus.emit('hazard:looming', state);

    this.clearCooldownTimer();
    this.clearTimer = globalThis.setTimeout(() => {
      this.clearTimer = null;
      this.opts.bus.emit('hazard:looming', this.engine.getState(this.now()));
    }, DRISHTI_CONFIG.EMERGENCY.COOLDOWN_MS);
  }

  private clearCooldownTimer(): void {
    if (this.clearTimer !== null) {
      globalThis.clearTimeout(this.clearTimer);
      this.clearTimer = null;
    }
  }
}

/**
 * The alerts most worth having as instant cached clips: DANGER for every threat vehicle from
 * every side. Pre-synthesized in the background (cloudVoice.prewarm) when online.
 */
export function likelyAlertPhrases(language: LanguageTag): string[] {
  const directions: HazardDirection[] = ['LEFT', 'AHEAD', 'RIGHT'];
  const phrases = new Set<string>();
  for (const label of DRISHTI_CONFIG.EMERGENCY.THREAT_CLASSES) {
    for (const direction of directions) {
      phrases.add(
        composeAlertText({ tier: 'DANGER', kind: 'VEHICLE', label, direction, steps: 3 }, language),
      );
    }
  }
  return [...phrases];
}
