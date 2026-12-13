/**
 * The home page's demo runs the app's real language pipeline (transcript cleaning, language
 * detection, intent routing, the ≤ 20-word composers) against an example scene instead of a
 * camera. Only what needs the camera or the cloud (reading notes, memory, identifying items)
 * is declined, honestly, with a pointer to the app.
 */
import type {
  DetectedObjectRecord,
  LanguageTag,
  ProximityTier,
  SpatialSector,
} from '../../contracts';
import {
  applyReadingIntent,
  readPrivacyCommand,
  readReadingIntent,
  resolveIntent,
  resolveMemoryIntent,
} from '../../engine/audio/intentRouter';
import { LANGUAGE_INFO, cleanTranscript, detectLanguage } from '../../engine/audio/language';
import {
  composeClearanceResponse,
  composeCurtainBlockedResponse,
  composeFindResponse,
  composePrivacyResponse,
  composeSceneSummary,
} from '../../engine/audio/responseComposer';

export interface SceneObject {
  label: string;
  /** Shown on the scene card. */
  name: string;
  sector: SpatialSector;
  proximity: ProximityTier;
  count?: number;
}

export interface Scene {
  id: string;
  name: string;
  objects: readonly SceneObject[];
}

export const SCENES: readonly Scene[] = [
  {
    id: 'street',
    name: 'Street',
    objects: [
      { label: 'bicycle', name: 'Bicycle', sector: 'LEFT', proximity: 'CLOSE' },
      { label: 'person', name: 'People', sector: 'CENTER', proximity: 'MID', count: 2 },
      { label: 'car', name: 'Car', sector: 'RIGHT', proximity: 'FAR' },
    ],
  },
  {
    id: 'room',
    name: 'Room',
    objects: [
      { label: 'chair', name: 'Chair', sector: 'LEFT', proximity: 'CLOSE' },
      { label: 'dog', name: 'Dog', sector: 'CENTER', proximity: 'MID' },
      { label: 'tv', name: 'TV', sector: 'RIGHT', proximity: 'MID' },
      { label: 'couch', name: 'Sofa', sector: 'RIGHT', proximity: 'FAR' },
    ],
  },
  {
    id: 'clear',
    name: 'Clear path',
    objects: [
      { label: 'bench', name: 'Bench', sector: 'LEFT', proximity: 'FAR' },
      { label: 'potted plant', name: 'Plant', sector: 'RIGHT', proximity: 'MID' },
    ],
  },
];

const CENTRE_X: Record<SpatialSector, number> = { LEFT: 0.17, CENTER: 0.5, RIGHT: 0.83 };
const SIZE: Record<ProximityTier, number> = { CLOSE: 0.42, MID: 0.22, FAR: 0.09 };

/** The detector records the composers expect, built from the example scene. */
function records(scene: Scene, now: number): DetectedObjectRecord[] {
  return scene.objects.flatMap((o, i) =>
    Array.from({ length: o.count ?? 1 }, (_, n) => {
      const size = SIZE[o.proximity];
      const xCenter = CENTRE_X[o.sector] + n * 0.04;
      const x = Math.max(0, xCenter - size / 2);
      const y = 0.95 - size * 1.6;
      return {
        trackId: `${scene.id}-${i}-${n}`,
        label: o.label,
        confidence: 0.9,
        bbox: {
          x,
          y,
          width: size,
          height: size * 1.6,
          xCenter,
          yCenter: y + size * 0.8,
          areaRatio: size * size * 1.6,
        },
        spatial: { sector: o.sector, proximity: o.proximity, confidence: 0.9 },
        timestamp: now,
      };
    }),
  );
}

export type NeedsApp = 'reading' | 'cloud' | 'memory';

export type DemoReply =
  | {
      kind: 'answer';
      language: LanguageTag;
      text: string;
      /** The same answer composed in English, for visitors who don't read the language. */
      english: string;
    }
  | { kind: 'curtain'; language: LanguageTag; text: string; english: string; curtain: boolean }
  | { kind: 'silent'; language: LanguageTag }
  | { kind: 'needs-app'; language: LanguageTag; reason: NeedsApp };

export function languageName(language: LanguageTag): string {
  return LANGUAGE_INFO[language].name;
}

/** Answer one typed or dictated question the way the app would, against `scene`. */
export function answer(raw: string, scene: Scene, curtain: boolean): DemoReply {
  const cleaned = cleanTranscript(raw);
  const language = detectLanguage(raw);
  if (cleaned !== '' && resolveMemoryIntent(cleaned)) {
    return { kind: 'needs-app', language, reason: 'memory' };
  }
  const intent = applyReadingIntent(resolveIntent(cleaned, language));
  const lang = intent.language;

  if (intent.intent === 'UNKNOWN_FALLBACK') return { kind: 'silent', language: lang };

  if (intent.intent === 'PRIVACY_TOGGLE') {
    const command = readPrivacyCommand(intent);
    const next = command === 'CURTAIN_ON' ? true : command === 'CURTAIN_OFF' ? false : !curtain;
    return {
      kind: 'curtain',
      language: lang,
      curtain: next,
      text: composePrivacyResponse(next, lang),
      english: composePrivacyResponse(next, 'en-IN'),
    };
  }

  const both = (compose: (l: LanguageTag) => string): DemoReply => ({
    kind: 'answer',
    language: lang,
    text: compose(lang),
    english: compose('en-IN'),
  });

  if (curtain) return both((l) => composeCurtainBlockedResponse(l));
  if (readReadingIntent(intent)) return { kind: 'needs-app', language: lang, reason: 'reading' };
  if (intent.routeTarget === 'CLOUD_GEMINI_VLM') {
    return { kind: 'needs-app', language: lang, reason: 'cloud' };
  }

  const active = records(scene, Date.now());
  switch (intent.intent) {
    case 'FIND_OBJECT': {
      const label = intent.targetEntity ?? '';
      const record = active.find((r) => r.label === label);
      const recall = record ? { record, horizon: 'ACTIVE' as const, ageMs: 0 } : null;
      return both((l) => composeFindResponse(label, recall, l));
    }
    case 'CLEARANCE_CHECK':
      return both((l) => composeClearanceResponse(active, l, false));
    default:
      return both((l) => composeSceneSummary(active, l, false));
  }
}
