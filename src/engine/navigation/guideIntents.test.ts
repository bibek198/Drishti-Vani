import { describe, expect, it } from 'vitest';
import { cleanTranscript } from '../audio/language';
import { resolveGuideCommand } from './guideIntents';

const cmd = (text: string, active = false) => resolveGuideCommand(cleanTranscript(text), active);

describe('resolveGuideCommand', () => {
  it('starts free guiding in Hinglish, Gujarati and English', () => {
    for (const text of [
      'Guide karo',
      'Rasta dikhao',
      'guide me',
      'Navigation chalu karo',
      'Rasto batavo',
    ]) {
      expect(cmd(text)).toEqual({ kind: 'START', target: null, targetWord: null });
    }
  });

  it('starts toward a target', () => {
    expect(cmd('Darwaze tak le chalo')).toMatchObject({ kind: 'START', targetWord: 'darwaze' });
    expect(cmd('Kursi tak le chaliye')).toEqual({
      kind: 'START',
      target: 'chair',
      targetWord: 'kursi',
    });
    expect(cmd('Take me to the chair')).toEqual({
      kind: 'START',
      target: 'chair',
      targetWord: 'chair',
    });
  });

  it('stops by explicit command, and by a bare "ruko" only while guiding', () => {
    expect(cmd('Guide band karo')).toEqual({ kind: 'STOP' });
    expect(cmd('stop guide')).toEqual({ kind: 'STOP' });
    expect(cmd('Ruko', true)).toEqual({ kind: 'STOP' });
    expect(cmd('Bas', true)).toEqual({ kind: 'STOP' });
    expect(cmd('Ruko', false)).toBeNull();
  });

  it('leaves other questions alone', () => {
    for (const text of [
      'Rasta saaf hai?',
      'Bottle kahan hai?',
      'Hello',
      'how do I navigate this menu',
    ]) {
      expect(cmd(text)).toBeNull();
    }
  });
});
