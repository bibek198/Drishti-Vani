import { describe, expect, it } from 'vitest';
import type { LanguageTag } from '../../contracts';
import { resolveIntent } from '../../engine/audio/intentRouter';
import { cleanTranscript, detectLanguage } from '../../engine/audio/language';
import { evaluateAcousticInput } from '../../engine/audio/acousticGate';
import { buildSimulatorAction, SIMULATOR_BUTTONS } from './presets';

const LANGS: LanguageTag[] = ['hi-IN', 'gu-IN', 'en-IN'];

describe('simulator presets', () => {
  it('every spoken preset passes the gate and resolves to its declared intent in every language', () => {
    for (const lang of LANGS) {
      for (const curtain of [false, true]) {
        for (const b of SIMULATOR_BUTTONS) {
          if (b.actionId === 'TRIGGER_EMERGENCY_SIM') continue;
          const action = buildSimulatorAction(b.actionId, lang, curtain);
          const cleaned = cleanTranscript(action.simulatedTranscript);
          expect(
            evaluateAcousticInput({ confidence: 1, cleanedTranscript: cleaned }).valid,
            action.simulatedTranscript,
          ).toBe(true);
          const intent = resolveIntent(cleaned, lang);
          expect(intent.intent, `${lang}: ${action.simulatedTranscript}`).toBe(
            action.associatedIntent,
          );
          expect(detectLanguage(cleaned, lang)).toBe(
            lang === 'en-IN' ? detectLanguage(cleaned) : lang,
          );
        }
      }
    }
  });

  it('privacy button issues the command that flips the current state', () => {
    expect(buildSimulatorAction('TRIGGER_PRIVACY_TOGGLE', 'hi-IN', false).simulatedTranscript).toBe(
      'Parda lagao',
    );
    expect(buildSimulatorAction('TRIGGER_PRIVACY_TOGGLE', 'hi-IN', true).simulatedTranscript).toBe(
      'Parda hatao',
    );
    const off = resolveIntent(cleanTranscript('Privacy off'), 'en-IN');
    expect(off.targetEntity).toBe('CURTAIN_OFF');
  });

  it('hazard trigger carries a centred vehicle mock payload', () => {
    expect(buildSimulatorAction('TRIGGER_EMERGENCY_SIM', 'gu-IN', false).mockDataPayload).toEqual({
      mockLabel: 'car',
      mockSector: 'CENTER',
      mockProximity: 'MID',
    });
  });
});
