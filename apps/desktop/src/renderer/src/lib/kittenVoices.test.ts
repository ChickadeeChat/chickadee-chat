import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isKittenVoice, KITTEN_STOCK_VOICES, kittenRenderer, kittenVoice } from './kittenVoices';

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
    expect(kittenVoice('Custom').rmsDb).toBeCloseTo(0.75 * Leo.rmsDb + 0.25 * Rosie.rmsDb);
  });

  const hostRender = () => vi.fn(async (): Promise<Float32Array | null> => new Float32Array([0.5]));

  it('brings a chunk to the common level', async () => {
    const pcm = await kittenRenderer({ render: hostRender() }, 'Julian', 1)({ phonemes: 'a', length: 1 });
    expect(pcm![0]).toBeCloseTo(0.5 * 10 ** (-2 / 20));
  });

  it('holds one voice and level across a line, whatever the blend does mid-line', async () => {
    const { Leo, Rosie } = KITTEN_STOCK_VOICES;
    const render = hostRender();
    settings.customVoiceBlend = 0.25;
    const chunk = kittenRenderer({ render }, 'Custom', 1.2);
    await chunk({ phonemes: 'a', length: 1 });
    settings.customVoiceBlend = 0.75;
    const later = await chunk({ phonemes: 'b', length: 2 });
    expect(render.mock.calls).toEqual([
      ['a', 1, 'Leo*0.75+Rosie*0.25', 1.2],
      ['b', 2, 'Leo*0.75+Rosie*0.25', 1.2],
    ]);
    expect(later![0]).toBeCloseTo(0.5 * 10 ** ((-20 - (0.75 * Leo.rmsDb + 0.25 * Rosie.rmsDb)) / 20));
  });

  it('passes on a chunk the host could not render', async () => {
    const render = hostRender().mockResolvedValue(null);
    expect(await kittenRenderer({ render }, 'Rose', 1)({ phonemes: 'a', length: 1 })).toBeNull();
  });

  it("takes the Custom voice's gender from the heavier voice, A at an even blend", () => {
    expect(kittenVoice('Custom').gender).toBe('male');
    settings.customVoiceBlend = 0.55;
    expect(kittenVoice('Custom').gender).toBe('female');
  });
});
