import { describe, expect, it } from 'vitest';
import type {
  DetectedObjectRecord,
  LanguageTag,
  ProximityTier,
  SpatialSector,
} from '../../contracts';
import { countWords } from './brevity';
import {
  composeClearanceResponse,
  composeCloudErrorResponse,
  composeFindResponse,
  composePrivacyResponse,
  composeSceneSummary,
  sanitizeSpokenAnswer,
} from './responseComposer';

const LANGS: LanguageTag[] = ['hi-IN', 'gu-IN', 'en-IN'];

function rec(
  label: string,
  sector: SpatialSector,
  proximity: ProximityTier,
  area = 0.15,
): DetectedObjectRecord {
  return {
    trackId: `${label}-${sector}`,
    label,
    confidence: 0.9,
    bbox: { x: 0, y: 0, width: 0.3, height: 0.5, xCenter: 0.5, yCenter: 0.5, areaRatio: area },
    spatial: { sector, proximity, confidence: 0.9 },
    timestamp: 0,
  };
}

describe('response composer', () => {
  it('reproduces the Journey A clearance answer (Hindi, chair centre mid)', () => {
    const text = composeClearanceResponse([rec('chair', 'CENTER', 'MID', 0.18)], 'hi-IN', false);
    expect(text).toBe('Rasta saaf nahi hai, samne kursi hai. Right side se nikal sakte hain.');
    expect(countWords(text)).toBeLessThanOrEqual(20);
  });

  it('suggests the free side and says stop when both sides are blocked', () => {
    const rightBlocked = [rec('chair', 'CENTER', 'MID'), rec('person', 'RIGHT', 'CLOSE')];
    expect(composeClearanceResponse(rightBlocked, 'en-IN', false)).toBe(
      'Path blocked, chair ahead. Move to your left.',
    );
    const allBlocked = [...rightBlocked, rec('bench', 'LEFT', 'MID')];
    expect(composeClearanceResponse(allBlocked, 'gu-IN', false)).toBe(
      'Rasto saaf nathi, saame khurshi che. Ubha raho.',
    );
  });

  it('ignores far objects for clearance and never claims clear in the dark', () => {
    expect(composeClearanceResponse([rec('chair', 'CENTER', 'FAR')], 'hi-IN', false)).toBe(
      'Rasta bilkul saaf hai.',
    );
    expect(composeClearanceResponse([], 'hi-IN', true)).toContain('Roshni');
  });

  it('answers find queries from active and decay horizons', () => {
    const active = {
      record: rec('bottle', 'RIGHT', 'MID'),
      horizon: 'ACTIVE' as const,
      ageMs: 200,
    };
    expect(composeFindResponse('bottle', active, 'hi-IN')).toBe(
      'Bottle aapke daayein, thoda aage hai.',
    );
    const decay = { record: rec('bottle', 'RIGHT', 'MID'), horizon: 'DECAY' as const, ageMs: 4200 };
    expect(composeFindResponse('bottle', decay, 'hi-IN')).toBe(
      '4 second pehle bottle aapke daayein tha.',
    );
    expect(composeFindResponse('bottle', decay, 'en-IN')).toBe(
      'Bottle was on your right 4 seconds ago.',
    );
    expect(composeFindResponse('chair', null, 'gu-IN')).toBe('Khurshi nathi dekhatu.');
  });

  it('summarizes the closest three object groups, counting repeats', () => {
    const scene = [
      rec('bottle', 'RIGHT', 'FAR', 0.02),
      rec('chair', 'CENTER', 'CLOSE', 0.3),
      rec('person', 'LEFT', 'MID', 0.12),
      rec('person', 'RIGHT', 'FAR', 0.03),
      rec('cup', 'CENTER', 'FAR', 0.01),
    ];
    expect(composeSceneSummary(scene, 'hi-IN', false)).toBe(
      'Kursi samne paas, 2 log baayein aur daayein, bottle daayein.',
    );
    expect(composeSceneSummary([], 'en-IN', false)).toBe('Nothing notable in front of you.');
  });

  it('mentions both of two same-class objects (COCO two-cats scene)', () => {
    const cats = [rec('cat', 'LEFT', 'CLOSE', 0.3), rec('cat', 'RIGHT', 'CLOSE', 0.28)];
    expect(composeSceneSummary(cats, 'hi-IN', false)).toBe('2 billi baayein aur daayein paas.');
    expect(composeSceneSummary(cats, 'en-IN', false)).toBe('2 cats left and right close.');
    expect(composeSceneSummary(cats, 'gu-IN', false)).toBe(
      '2 biladi dabi baju ane jamni baju najik.',
    );
  });

  it('keeps every fixed phrase within 20 words in every language', () => {
    for (const lang of LANGS) {
      for (const text of [
        composePrivacyResponse(true, lang),
        composePrivacyResponse(false, lang),
        composeCloudErrorResponse('NETWORK_TIMEOUT', lang),
        composeCloudErrorResponse('API_KEY_INVALID', lang),
        composeCloudErrorResponse('VLM_REFUSAL', lang),
        composeSceneSummary([], lang, true),
      ]) {
        expect(countWords(text)).toBeGreaterThan(0);
        expect(countWords(text)).toBeLessThanOrEqual(20);
      }
    }
  });

  it('strips filler and markdown from cloud answers and caps at 20 words', () => {
    expect(
      sanitizeSpokenAnswer('Sure! Looking at the image, **Yeh 500 rupaye ka note hai.**'),
    ).toBe('Yeh 500 rupaye ka note hai.');
    expect(sanitizeSpokenAnswer('I can see that it is a 100 rupee note.')).toBe(
      'It is a 100 rupee note.',
    );
    const long = Array.from({ length: 40 }, () => 'word').join(' ');
    expect(countWords(sanitizeSpokenAnswer(long))).toBe(20);
  });
});
