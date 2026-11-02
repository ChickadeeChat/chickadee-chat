// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TtsVoice } from '../../../ipc/channels';
import { resolveVoice } from './voices';

const VOICES: TtsVoice[] = [
  { id: 'zira', lang: 'en-US', gender: 'female' },
  { id: 'david', lang: 'en-US', gender: 'male' },
  { id: 'george', lang: 'en-GB', gender: 'male' },
  { id: 'hedda', lang: 'de-DE', gender: 'female' },
];

describe('resolveVoice', () => {
  it('picks the voice matching language and gender at neutral pitch', () => {
    expect(resolveVoice('us-female', VOICES)).toEqual({ voiceId: 'zira', pitch: 1 });
    expect(resolveVoice('us-male', VOICES)).toEqual({ voiceId: 'david', pitch: 1 });
    expect(resolveVoice('uk-male', VOICES)).toEqual({ voiceId: 'george', pitch: 1 });
  });

  it('falls back to the first voice of the language with a pitch hint on a gender mismatch', () => {
    expect(resolveVoice('uk-female', VOICES)).toEqual({ voiceId: 'george', pitch: 1.15 });
  });

  it('uses an English voice when the language is missing', () => {
    expect(resolveVoice('au-male', VOICES)).toEqual({ voiceId: 'david', pitch: 1 });
  });

  it('uses any voice when there is no English one', () => {
    expect(resolveVoice('us-male', [VOICES[3]])).toEqual({ voiceId: 'hedda', pitch: 0.85 });
  });

  it('gives the system default with no voices, an empty id or an unknown id', () => {
    const none = { voiceId: '', pitch: 1 };
    expect(resolveVoice('us-female', [])).toEqual(none);
    expect(resolveVoice('', VOICES)).toEqual(none);
    expect(resolveVoice('not-a-group', VOICES)).toEqual(none);
  });
});

describe('loadVoices', () => {
  afterEach(() => {
    vi.resetModules();
  });

  async function fresh(voices: ReturnType<typeof vi.fn>) {
    vi.resetModules();
    window.chickadee = { tts: { voices } } as unknown as typeof window.chickadee;
    return (await import('./voices')).loadVoices;
  }

  it('asks main once for two loads', async () => {
    const voices = vi.fn().mockResolvedValue(VOICES);
    const loadVoices = await fresh(voices);
    await loadVoices();
    expect(await loadVoices()).toEqual(VOICES);
    expect(voices).toHaveBeenCalledTimes(1);
  });

  it('retries after an empty list', async () => {
    const voices = vi.fn().mockResolvedValueOnce([]).mockResolvedValue(VOICES);
    const loadVoices = await fresh(voices);
    expect(await loadVoices()).toEqual([]);
    expect(await loadVoices()).toEqual(VOICES);
    expect(voices).toHaveBeenCalledTimes(2);
  });
});
