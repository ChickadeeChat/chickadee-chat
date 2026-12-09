// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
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
  it('prefers a US English voice of the gender at neutral pitch', () => {
    expect(resolveVoice('female', VOICES)).toEqual({ voiceId: 'zira', pitch: 1 });
    expect(resolveVoice('male', [VOICES[2], VOICES[1]])).toEqual({ voiceId: 'david', pitch: 1 });
  });

  it('uses another English voice of the gender when US English has none', () => {
    expect(resolveVoice('male', [VOICES[2], VOICES[3]])).toEqual({ voiceId: 'george', pitch: 1 });
  });

  it('falls back to the first voice with a pitch hint on a gender mismatch', () => {
    expect(resolveVoice('female', [VOICES[1], VOICES[2]])).toEqual({ voiceId: 'david', pitch: 1.15 });
    expect(resolveVoice('male', [VOICES[3]])).toEqual({ voiceId: 'hedda', pitch: 0.85 });
  });

  it('gives the system default with no voices, an empty id or an unknown id', () => {
    const none = { voiceId: '', pitch: 1 };
    expect(resolveVoice('female', [])).toEqual(none);
    expect(resolveVoice('', VOICES)).toEqual(none);
    expect(resolveVoice('us-female', VOICES)).toEqual(none);
  });
});

describe('loadVoices', () => {
  afterEach(() => {
    vi.resetModules();
  });

  async function fresh(voices: ReturnType<typeof vi.fn>) {
    vi.resetModules();
    window.chickadee = { tts: { voices } } satisfies BridgeStub as unknown as typeof window.chickadee;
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
