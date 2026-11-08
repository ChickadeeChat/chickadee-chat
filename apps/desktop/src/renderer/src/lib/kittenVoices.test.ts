import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isKittenVoice, KITTEN_STOCK_VOICES, kittenLevel, kittenVoice } from './kittenVoices';

const settings = vi.hoisted(() => ({ customVoiceA: 'Leo', customVoiceB: 'Rosie', customVoiceBlend: 0.5 }) as Record<string, unknown>);
vi.mock('./settings', () => ({ readSetting: (key: string) => settings[key] }));

describe('kittenVoices', () => {
  beforeEach(() => {
    Object.assign(settings, { customVoiceA: 'Leo', customVoiceB: 'Rosie', customVoiceBlend: 0.5 });
  });

  it('knows the playable voices, and no Object.prototype key or bare stock voice', () => {
    expect(isKittenVoice('Rose')).toBe(true);
    expect(isKittenVoice('Custom')).toBe(true);
    expect(isKittenVoice('Bella')).toBe(false);
    expect(isKittenVoice('constructor')).toBe(false);
    expect(isKittenVoice('')).toBe(false);
  });

  it('sends a named voice by its name', () => {
    expect(kittenVoice('Julian')).toEqual({ gender: 'male', rmsDb: -18.0, wire: 'Julian' });
    expect(kittenLevel('Julian')).toBeCloseTo(10 ** (-2 / 20));
  });

  it('sends the Custom voice as its recipe, with short weights', () => {
    settings.customVoiceBlend = 0.7;
    expect(kittenVoice('Custom').wire).toBe('Leo*0.30+Rosie*0.70');
    settings.customVoiceBlend = 0;
    expect(kittenVoice('Custom').wire).toBe('Leo*1.00+Rosie*0.00');
  });

  it("levels the Custom voice between its two voices' measured loudness, in dB", () => {
    const { Leo, Rosie } = KITTEN_STOCK_VOICES;
    settings.customVoiceBlend = 0.25;
    const rmsDb = 0.75 * Leo.rmsDb + 0.25 * Rosie.rmsDb;
    expect(kittenVoice('Custom').rmsDb).toBeCloseTo(rmsDb);
    expect(kittenLevel('Custom')).toBeCloseTo(10 ** ((-20 - rmsDb) / 20));
  });

  it("takes the Custom voice's gender from the heavier voice, A at an even blend", () => {
    expect(kittenVoice('Custom').gender).toBe('male');
    settings.customVoiceBlend = 0.55;
    expect(kittenVoice('Custom').gender).toBe('female');
  });
});
