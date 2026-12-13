import type { EmergencyToneConfig, LanguageTag } from '../../contracts';
import { pickPhrase } from '../audio/language';
import { spokenLabel } from '../vision/labels';
import { GUIDE, type FreePath, type PathState } from './freePath';

/**
 * Turns a free-path result into a short panned tick (parking-sensor style):
 *  - pan points toward where to walk (Mobilio: the louder ear says which way to turn)
 *  - pitch is higher when the way straight ahead is clear, lower when steering or blocked
 *  - ticks come faster as the nearest obstacle in the body corridor gets closer
 *  - a slow, quiet heartbeat while all is clear, so the user knows guidance is running
 */
export interface GuideCue {
  /** Time until the next tick. */
  intervalMs: number;
  tone: Partial<EmergencyToneConfig>;
}

const TICK_MS = 45;
const HEARTBEAT_MS = 2200;
const FASTEST_MS = 180;
const SLOWEST_MS = 900;

/** Interval between ticks for an obstacle at `m` metres (closer = faster). */
export function tickIntervalMs(m: number): number {
  if (!Number.isFinite(m) || m >= GUIDE.CLEAR_M) return HEARTBEAT_MS;
  const t = Math.max(
    0,
    Math.min(1, (m - GUIDE.BLOCKED_M * 0.5) / (GUIDE.CLEAR_M - GUIDE.BLOCKED_M * 0.5)),
  );
  return Math.round(FASTEST_MS + t * (SLOWEST_MS - FASTEST_MS));
}

function tick(frequencyHz: number, pan: number, peak: number): Partial<EmergencyToneConfig> {
  return {
    oscillatorType: 'sine',
    frequencyHz,
    durationMs: TICK_MS,
    pulses: 1,
    pan: Math.max(-1, Math.min(1, pan)),
    gain: { initial: 0, peak, rampUpMs: 5, rampDownMs: 20 },
  };
}

export function cueFor(path: FreePath): GuideCue {
  switch (path.state) {
    case 'CLEAR':
      return Number.isFinite(path.aheadM) && path.aheadM < GUIDE.CLEAR_M
        ? { intervalMs: tickIntervalMs(path.aheadM), tone: tick(660, 0, 0.35) }
        : { intervalMs: HEARTBEAT_MS, tone: tick(520, 0, 0.12) };
    case 'STEER':
      return {
        intervalMs: Math.min(tickIntervalMs(path.aheadM), 600),
        tone: tick(440, path.steer, 0.4),
      };
    case 'BLOCKED':
      return { intervalMs: FASTEST_MS, tone: tick(330, 0, 0.45) };
  }
}

// ───────────────────────────── spoken guide events ─────────────────────────────

type Table = Partial<Record<LanguageTag, string>>;

export function composeGuideStarted(language: LanguageTag, target: string | null): string {
  if (target) {
    const name = spokenLabel(target, language);
    return pickPhrase(
      {
        'hi-IN': `Theek hai, ${name} ki taraf le chalti hoon. Awaaz ki taraf chaliye.`,
        'gu-IN': `Saru, ${name} taraf lai jau chhu. Avaaj ni taraf chalo.`,
        'en-IN': `Okay, guiding you to the ${name}. Walk toward the sound.`,
      },
      language,
    );
  }
  return pickPhrase(
    {
      'hi-IN':
        'Guide chalu. Awaaz jis taraf ho, us taraf chaliye. Rukne ke liye guide band boliye.',
      'gu-IN': 'Guide chalu. Avaaj je taraf hoy, te taraf chalo. Bandh karva guide bandh bolo.',
      'en-IN': 'Guide on. Walk toward the sound. Say stop guide to end.',
    },
    language,
  );
}

export function composeGuideStopped(language: LanguageTag): string {
  return pickPhrase(
    { 'hi-IN': 'Guide band.', 'gu-IN': 'Guide bandh.', 'en-IN': 'Guide off.' },
    language,
  );
}

/** Spoken only when the path state changes (rate-limited by the controller). */
export function composePathChange(
  state: PathState,
  path: FreePath,
  language: LanguageTag,
): string | null {
  const what = path.aheadLabel ? spokenLabel(path.aheadLabel, language) : null;
  if (state === 'STEER') {
    const right = path.steer > 0;
    const t: Table = what
      ? {
          'hi-IN': `${what} aage, thoda ${right ? 'daayein' : 'baayein'} chaliye.`,
          'gu-IN': `${what} aagal, thodu ${right ? 'jamni' : 'dabi'} baju chalo.`,
          'en-IN': `${what} ahead, move a little ${right ? 'right' : 'left'}.`,
        }
      : {
          'hi-IN': `Thoda ${right ? 'daayein' : 'baayein'} chaliye.`,
          'gu-IN': `Thodu ${right ? 'jamni' : 'dabi'} baju chalo.`,
          'en-IN': `Move a little ${right ? 'right' : 'left'}.`,
        };
    return capitalize(pickPhrase(t, language));
  }
  if (state === 'BLOCKED') {
    const t: Table = what
      ? {
          'hi-IN': `Ruk jaiye, aage ${what} hai.`,
          'gu-IN': `Ubha raho, aagal ${what} che.`,
          'en-IN': `Stop, ${what} ahead.`,
        }
      : {
          'hi-IN': 'Ruk jaiye, aage rasta band hai.',
          'gu-IN': 'Ubha raho, aagal rasto bandh che.',
          'en-IN': 'Stop, the way ahead is blocked.',
        };
    return pickPhrase(t, language);
  }
  return pickPhrase(
    { 'hi-IN': 'Ab seedha chaliye.', 'gu-IN': 'Have sidha chalo.', 'en-IN': 'Now go straight.' },
    language,
  );
}

export function composeArrived(target: string, language: LanguageTag): string {
  const name = spokenLabel(target, language);
  return pickPhrase(
    {
      'hi-IN': `Pahunch gaye. ${capitalize(name)} aapke saamne hai.`,
      'gu-IN': `Pahochi gaya. ${capitalize(name)} tamari saame che.`,
      'en-IN': `You have arrived. The ${name} is in front of you.`,
    },
    language,
  );
}

export function composeTargetNotSeen(target: string, language: LanguageTag): string {
  const name = spokenLabel(target, language);
  return pickPhrase(
    {
      'hi-IN': `${capitalize(name)} abhi nahi dikh raha. Dheere se ghoomiye.`,
      'gu-IN': `${capitalize(name)} atyare nathi dekhatu. Dhire thi faro.`,
      'en-IN': `I cannot see the ${name} yet. Turn slowly.`,
    },
    language,
  );
}

function capitalize(s: string): string {
  return s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1);
}
