// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '@chickadee/shared';
import {
  activeVoices,
  clearDecodedCache,
  evictOldest,
  playClip,
  previewingClipId,
  stopClips,
  stopClipPreview,
  subscribeClipPreview,
  toggleLocalSoundboardMute,
  useSoundboardSilenced,
} from './soundboardPlayer';
import { getSharedAudioContext } from './audioContext';
import { readSetting, writeSettings } from './settings';

vi.mock('./audioContext', () => ({
  getSharedAudioContext: vi.fn(),
  getMasterBus: vi.fn(() => ({})),
}));

const playCue = vi.hoisted(() => vi.fn(() => true));
vi.mock('./sfx', () => ({ playCue }));

describe('soundboard mute', () => {
  beforeEach(() => {
    playCue.mockClear();
    writeSettings({ soundboardVolume: 0.7, soundboardMuted: false });
  });

  it('flips the mute, keeps the volume and plays the cue on every press', () => {
    toggleLocalSoundboardMute();
    expect(readSetting('soundboardMuted')).toBe(true);
    toggleLocalSoundboardMute();
    expect(readSetting('soundboardMuted')).toBe(false);
    expect(readSetting('soundboardVolume')).toBe(0.7);
    expect(playCue.mock.calls).toEqual([['mute-other'], ['mute-other']]);
  });

  it('at volume 0 restores the default volume and unmutes, muted or not', () => {
    for (const muted of [false, true]) {
      writeSettings({ soundboardVolume: 0, soundboardMuted: muted });
      toggleLocalSoundboardMute();
      expect(readSetting('soundboardVolume')).toBe(defaultSettings().soundboardVolume);
      expect(readSetting('soundboardMuted')).toBe(false);
    }
  });

  it('reads silent when muted or at volume 0', () => {
    const { result } = renderHook(() => useSoundboardSilenced());
    expect(result.current).toBe(false);
    act(() => writeSettings({ soundboardMuted: true }));
    expect(result.current).toBe(true);
    act(() => writeSettings({ soundboardMuted: false, soundboardVolume: 0 }));
    expect(result.current).toBe(true);
  });
});

// AudioBuffer isn't constructible in jsdom (no Web Audio API), so
// `as unknown as AudioBuffer` stands in for opaque buffers nothing here reads.
function fakeBuffer(): AudioBuffer {
  return {} as unknown as AudioBuffer;
}

interface FakeSourceNode {
  buffer: AudioBuffer | null;
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  onended: (() => void) | null;
}

describe('evictOldest', () => {
  it('does nothing while at or under the cap', () => {
    const cache = new Map([
      ['a', fakeBuffer()],
      ['b', fakeBuffer()],
    ]);
    evictOldest(cache, 2);
    expect([...cache.keys()]).toEqual(['a', 'b']);
  });

  it('drops the oldest (first-inserted) entries once over the cap', () => {
    const cache = new Map([
      ['a', fakeBuffer()],
      ['b', fakeBuffer()],
      ['c', fakeBuffer()],
    ]);
    evictOldest(cache, 2);
    expect([...cache.keys()]).toEqual(['b', 'c']);
  });

  it('respects re-insertion order (a caller "touching" a key protects it)', () => {
    const cache = new Map([
      ['a', fakeBuffer()],
      ['b', fakeBuffer()],
    ]);
    // Simulate a touch: re-insert 'a' so it reads as most-recently-used.
    const touched = cache.get('a')!;
    cache.delete('a');
    cache.set('a', touched);
    cache.set('c', fakeBuffer());
    evictOldest(cache, 2);
    expect([...cache.keys()]).toEqual(['a', 'c']);
  });

  it('is a no-op on an empty cache', () => {
    const cache = new Map<string, AudioBuffer>();
    evictOldest(cache, 5);
    expect(cache.size).toBe(0);
  });
});

describe('playClip', () => {
  let createdSources: FakeSourceNode[];
  let createdGains: { gain: { setValueAtTime: ReturnType<typeof vi.fn>; linearRampToValueAtTime: ReturnType<typeof vi.fn> } }[];
  // The shared volume and mute nodes are made on the first play only, so a clip's own gain is the last one made.
  const clipGain = () => createdGains[createdGains.length - 1];

  beforeEach(() => {
    createdSources = [];
    createdGains = [];
    const ctx = {
      currentTime: 0,
      destination: {},
      decodeAudioData: vi.fn().mockResolvedValue(fakeBuffer()),
      createBufferSource: vi.fn(() => {
        const src: FakeSourceNode = {
          buffer: null,
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          onended: null,
        };
        createdSources.push(src);
        return src as unknown as AudioBufferSourceNode;
      }),
      createGain: vi.fn(() => {
        const node = { gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn() };
        createdGains.push(node);
        return node;
      }),
    };
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx as unknown as AudioContext);
    window.chickadee = {
      soundboard: {
        cache: {
          read: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
        },
      },
    } satisfies BridgeStub as unknown as typeof window.chickadee;
    clearDecodedCache();
    stopClipPreview();
  });

  it('stops an ongoing preview when a different clip preview starts', async () => {
    await playClip('clip-1', 'custom', true);
    expect(createdSources).toHaveLength(1);
    expect(createdSources[0].start).toHaveBeenCalledTimes(1);
    expect(createdSources[0].stop).not.toHaveBeenCalled();

    await playClip('clip-2', 'custom', true);
    expect(createdSources).toHaveLength(2);
    expect(createdSources[0].stop).toHaveBeenCalledTimes(1);
    expect(createdSources[1].start).toHaveBeenCalledTimes(1);
    expect(createdSources[1].stop).not.toHaveBeenCalled();
  });

  it('never stops a triggered clip when a preview starts', async () => {
    await playClip('clip-1', 'custom');
    await playClip('clip-2', 'custom', true);
    expect(createdSources).toHaveLength(2);
    expect(createdSources[0].stop).not.toHaveBeenCalled();

    stopClipPreview();
    expect(createdSources[0].stop).not.toHaveBeenCalled();
    expect(createdSources[1].stop).toHaveBeenCalledTimes(1);
  });

  it('never stops a triggered clip when a preview of the same clip starts', async () => {
    await playClip('clip-1', 'custom');
    await playClip('clip-1', 'custom', true);
    expect(createdSources).toHaveLength(2);
    expect(createdSources[0].stop).not.toHaveBeenCalled();
  });

  it('stops active preview via stopClipPreview', async () => {
    await playClip('clip-1', 'custom', true);
    expect(createdSources[0].stop).not.toHaveBeenCalled();

    stopClipPreview();
    expect(createdSources[0].stop).toHaveBeenCalledTimes(1);
  });

  it('discards an in-flight preview if a newer preview starts before it decodes', async () => {
    let resolveFirstRead: (val: Uint8Array) => void = () => {};
    const firstReadPromise = new Promise<Uint8Array>((resolve) => {
      resolveFirstRead = resolve;
    });

    vi.mocked(window.chickadee!.soundboard.cache.read)
      .mockReturnValueOnce(firstReadPromise)
      .mockResolvedValueOnce(new Uint8Array([4, 5, 6]));

    const firstPlay = playClip('clip-slow', 'custom', true);
    const secondPlay = playClip('clip-fast', 'custom', true);

    expect(await secondPlay).toBe('started');
    expect(createdSources).toHaveLength(1);
    expect(createdSources[0].start).toHaveBeenCalledTimes(1);

    resolveFirstRead(new Uint8Array([1, 2, 3]));
    expect(await firstPlay).toBe('stopped');

    expect(createdSources).toHaveLength(1);
  });

  it('reports the previewing clip to subscribers until it is stopped or ends', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeClipPreview(listener);

    await playClip('clip-1', 'custom');
    expect(previewingClipId()).toBeNull();
    expect(listener).not.toHaveBeenCalled();

    await playClip('clip-2', 'custom', true);
    expect(previewingClipId()).toBe('clip-2');

    stopClipPreview();
    expect(previewingClipId()).toBeNull();

    await playClip('clip-3', 'custom', true);
    createdSources[2].onended?.();
    expect(previewingClipId()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();
  });

  it('ignores a replaced preview ending after its successor started', async () => {
    await playClip('clip-1', 'custom', true);
    await playClip('clip-2', 'custom', true);

    createdSources[0].onended?.();
    expect(previewingClipId()).toBe('clip-2');
  });

  it('plays only a slice, fading the edges it was given', async () => {
    await playClip('clip-1', 'custom', true, { startMs: 1500, endMs: 4000, fadeInMs: 10, fadeOutMs: 10 });
    expect(createdSources[0].start).toHaveBeenCalledWith(0, 1.5, 2.5);
    const { gain } = clipGain();
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0, 0);
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, expect.closeTo(0.01));
    expect(gain.setValueAtTime).toHaveBeenCalledWith(1, expect.closeTo(2.49));
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 2.5);
  });

  it('leaves an unfaded edge at full volume', async () => {
    await playClip('clip-1', 'custom', true, { startMs: 0, endMs: 4000, fadeInMs: 0, fadeOutMs: 10 });
    const { gain } = clipGain();
    expect(gain.setValueAtTime).toHaveBeenCalledWith(1, 0);
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledTimes(1);
  });

  it('plays the whole clip untouched without a slice', async () => {
    await playClip('clip-1', 'custom');
    expect(createdSources[0].start).toHaveBeenCalledWith();
    expect(clipGain().gain.setValueAtTime).toHaveBeenCalledWith(1, 0);
    expect(clipGain().gain.linearRampToValueAtTime).not.toHaveBeenCalled();
  });

  // The count is module state other tests leave raised, so these read it relative to where they start.
  it('holds a voice from the call until the clip ends', async () => {
    const base = activeVoices();
    const started = playClip('clip-1', 'custom');
    expect(activeVoices()).toBe(base + 1);
    expect(await started).toBe('started');
    expect(activeVoices()).toBe(base + 1);
    createdSources[0].onended?.();
    expect(activeVoices()).toBe(base);
  });

  it('releases the voice at once when the clip cannot start', async () => {
    const base = activeVoices();
    vi.mocked(window.chickadee!.soundboard.cache.read)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('cache read failed'));
    expect(await playClip('not-synced', 'custom')).toBe('missing');
    expect(await playClip('unreadable', 'custom')).toBe('failed');
    expect(activeVoices()).toBe(base);
  });

  it('holds no voice for a preview', async () => {
    const base = activeVoices();
    await playClip('clip-1', 'custom', true);
    expect(activeVoices()).toBe(base);
  });

  it('restarts a retriggered clip rather than layering it, releasing the voice it stopped', async () => {
    const base = activeVoices();
    await playClip('clip-1', 'custom');
    await playClip('clip-1', 'custom');
    expect(createdSources[0].stop).toHaveBeenCalledTimes(1);
    createdSources[0].onended?.();
    expect(activeVoices()).toBe(base + 1);
    // The stopped node's end must not unregister its replacement.
    await playClip('clip-1', 'custom');
    expect(createdSources[1].stop).toHaveBeenCalledTimes(1);
  });

  it('stops every triggered clip and leaves a preview playing', async () => {
    await playClip('clip-1', 'custom');
    await playClip('clip-2', 'custom', true);
    stopClips();
    expect(createdSources[0].stop).toHaveBeenCalledTimes(1);
    expect(createdSources[1].stop).not.toHaveBeenCalled();
  });

  it('stops only the triggered clips a match names', async () => {
    await playClip('clip-1', 'custom');
    await playClip('clip-2', 'custom');
    stopClips((ref) => ref === 'custom:clip-2');
    expect(createdSources[0].stop).not.toHaveBeenCalled();
    expect(createdSources[1].stop).toHaveBeenCalledTimes(1);
  });

  it('stops only the voices whose tag a match names, and a retrigger carries the new tag', async () => {
    await playClip('clip-a', 'custom', false, undefined, 'a');
    await playClip('clip-b', 'custom', false, undefined, 'b');
    await playClip('clip-c', 'custom');
    stopClips((_, tag) => tag === 'a');
    expect(createdSources.map((s) => s.stop.mock.calls.length)).toEqual([1, 0, 0]);

    await playClip('clip-b', 'custom', false, undefined, 'c');
    stopClips((_, tag) => tag === 'b');
    expect(createdSources[3].stop).not.toHaveBeenCalled();
    stopClips((_, tag) => tag === 'c');
    expect(createdSources[3].stop).toHaveBeenCalledTimes(1);
  });

  it('never starts a triggered clip still decoding when stopClips ran, and releases its voice', async () => {
    const base = activeVoices();
    const started = playClip('clip-1', 'custom');
    stopClips();
    expect(await started).toBe('stopped');
    expect(createdSources).toHaveLength(0);
    expect(activeVoices()).toBe(base);
  });
});

describe('the shared volume and mute', () => {
  interface FakeGain {
    gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn>; linearRampToValueAtTime: ReturnType<typeof vi.fn> };
    connect: ReturnType<typeof vi.fn>;
  }

  /** A fresh module graph, since the shared nodes are made once per module and kept. */
  async function fresh() {
    vi.resetModules();
    const player = await import('./soundboardPlayer');
    const settings = await import('./settings');
    const audio = await import('./audioContext');
    const gains: FakeGain[] = [];
    const ctx = {
      currentTime: 0,
      destination: {},
      decodeAudioData: vi.fn().mockResolvedValue(fakeBuffer()),
      createBufferSource: vi.fn(() => ({ buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null })),
      createGain: vi.fn(() => {
        const node: FakeGain = { gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn() };
        gains.push(node);
        return node;
      }),
    };
    vi.mocked(audio.getSharedAudioContext).mockReturnValue(ctx as unknown as AudioContext);
    window.chickadee = {
      soundboard: { cache: { read: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])) } },
    } satisfies BridgeStub as unknown as typeof window.chickadee;
    // The first play makes the clip's gain, then the volume bus, then the mute bus.
    await player.playClip('clip-1', 'custom');
    const [clipGain, volumeBus, muteBus] = gains;
    return { player, settings, gains, clipGain, volumeBus, muteBus };
  }

  it('routes a triggered clip through the mute, then the volume, then the master bus', async () => {
    const { clipGain, volumeBus, muteBus } = await fresh();
    expect(clipGain.connect).toHaveBeenCalledWith(muteBus);
    expect(muteBus.connect).toHaveBeenCalledWith(volumeBus);
    expect(volumeBus.connect).toHaveBeenCalledTimes(1);
  });

  it('routes a preview past the mute, straight to the volume', async () => {
    const { player, gains, volumeBus } = await fresh();
    await player.playClip('clip-2', 'custom', true);
    expect(gains.at(-1)!.connect).toHaveBeenCalledWith(volumeBus);
  });

  it('applies volume and mute live, to clips already sounding', async () => {
    const { settings, volumeBus, muteBus } = await fresh();
    settings.writeSetting('soundboardVolume', 0.3);
    expect(volumeBus.gain.value).toBe(0.3);
    settings.writeSetting('soundboardMuted', true);
    expect(muteBus.gain.value).toBe(0);
    settings.writeSetting('soundboardMuted', false);
    expect(muteBus.gain.value).toBe(1);
  });

  it('never applies a negative volume', async () => {
    const { settings, volumeBus } = await fresh();
    settings.writeSetting('soundboardVolume', -0.5);
    expect(volumeBus.gain.value).toBe(0);
  });
});
