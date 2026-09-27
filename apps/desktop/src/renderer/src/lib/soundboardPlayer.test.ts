// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeVoices,
  clearDecodedCache,
  evictOldest,
  playClip,
  previewingClipId,
  stopClipPreview,
  subscribeClipPreview,
} from './soundboardPlayer';
import { getSharedAudioContext } from './audioContext';

vi.mock('./audioContext', () => ({
  getSharedAudioContext: vi.fn(),
  getMasterBus: vi.fn(() => ({})),
}));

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
    } as unknown as typeof window.chickadee;
    clearDecodedCache();
    stopClipPreview();
  });

  it('stops an ongoing preview when a different clip preview starts', async () => {
    await playClip('clip-1', 'custom', 1, true);
    expect(createdSources).toHaveLength(1);
    expect(createdSources[0].start).toHaveBeenCalledTimes(1);
    expect(createdSources[0].stop).not.toHaveBeenCalled();

    await playClip('clip-2', 'custom', 1, true);
    expect(createdSources).toHaveLength(2);
    expect(createdSources[0].stop).toHaveBeenCalledTimes(1);
    expect(createdSources[1].start).toHaveBeenCalledTimes(1);
    expect(createdSources[1].stop).not.toHaveBeenCalled();
  });

  it('never stops a triggered clip when a preview starts', async () => {
    await playClip('clip-1', 'custom', 1);
    await playClip('clip-2', 'custom', 1, true);
    expect(createdSources).toHaveLength(2);
    expect(createdSources[0].stop).not.toHaveBeenCalled();

    stopClipPreview();
    expect(createdSources[0].stop).not.toHaveBeenCalled();
    expect(createdSources[1].stop).toHaveBeenCalledTimes(1);
  });

  it('stops active preview via stopClipPreview', async () => {
    await playClip('clip-1', 'custom', 1, true);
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

    const firstPlay = playClip('clip-slow', 'custom', 1, true);
    const secondPlay = playClip('clip-fast', 'custom', 1, true);

    await secondPlay;
    expect(createdSources).toHaveLength(1);
    expect(createdSources[0].start).toHaveBeenCalledTimes(1);

    resolveFirstRead(new Uint8Array([1, 2, 3]));
    await firstPlay;

    expect(createdSources).toHaveLength(1);
  });

  it('reports the previewing clip to subscribers until it is stopped or ends', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeClipPreview(listener);

    await playClip('clip-1', 'custom', 1);
    expect(previewingClipId()).toBeNull();
    expect(listener).not.toHaveBeenCalled();

    await playClip('clip-2', 'custom', 1, true);
    expect(previewingClipId()).toBe('clip-2');

    stopClipPreview();
    expect(previewingClipId()).toBeNull();

    await playClip('clip-3', 'custom', 1, true);
    createdSources[2].onended?.();
    expect(previewingClipId()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();
  });

  it('ignores a replaced preview ending after its successor started', async () => {
    await playClip('clip-1', 'custom', 1, true);
    await playClip('clip-2', 'custom', 1, true);

    createdSources[0].onended?.();
    expect(previewingClipId()).toBe('clip-2');
  });

  it('plays only a slice, fading the edges it was given', async () => {
    await playClip('clip-1', 'custom', 0.8, true, { startMs: 1500, endMs: 4000, fadeInMs: 10, fadeOutMs: 10 });
    expect(createdSources[0].start).toHaveBeenCalledWith(0, 1.5, 2.5);
    const { gain } = createdGains[0];
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0, 0);
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.8, expect.closeTo(0.01));
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0.8, expect.closeTo(2.49));
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 2.5);
  });

  it('leaves an unfaded edge at full volume', async () => {
    await playClip('clip-1', 'custom', 0.8, true, { startMs: 0, endMs: 4000, fadeInMs: 0, fadeOutMs: 10 });
    const { gain } = createdGains[0];
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0.8, 0);
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledTimes(1);
  });

  it('plays the whole clip untouched without a slice', async () => {
    await playClip('clip-1', 'custom', 0.8);
    expect(createdSources[0].start).toHaveBeenCalledWith();
    expect(createdGains[0].gain.setValueAtTime).toHaveBeenCalledWith(0.8, 0);
    expect(createdGains[0].gain.linearRampToValueAtTime).not.toHaveBeenCalled();
  });

  // The count is module state other tests leave raised, so these read it relative to where they start.
  it('holds a voice from the call until the clip ends', async () => {
    const base = activeVoices();
    const started = playClip('clip-1', 'custom', 1);
    expect(activeVoices()).toBe(base + 1);
    expect(await started).toBe(true);
    expect(activeVoices()).toBe(base + 1);
    createdSources[0].onended?.();
    expect(activeVoices()).toBe(base);
  });

  it('releases the voice at once when the clip cannot start', async () => {
    const base = activeVoices();
    vi.mocked(window.chickadee!.soundboard.cache.read)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('cache read failed'));
    expect(await playClip('not-synced', 'custom', 1)).toBe(false);
    expect(await playClip('unreadable', 'custom', 1)).toBe(false);
    expect(activeVoices()).toBe(base);
  });

  it('holds no voice for a preview', async () => {
    const base = activeVoices();
    await playClip('clip-1', 'custom', 1, true);
    expect(activeVoices()).toBe(base);
  });

  it('restarts a retriggered clip rather than layering it, releasing the voice it stopped', async () => {
    const base = activeVoices();
    await playClip('clip-1', 'custom', 1);
    await playClip('clip-1', 'custom', 1);
    expect(createdSources[0].stop).toHaveBeenCalledTimes(1);
    createdSources[0].onended?.();
    expect(activeVoices()).toBe(base + 1);
    // The stopped node's end must not unregister its replacement.
    await playClip('clip-1', 'custom', 1);
    expect(createdSources[1].stop).toHaveBeenCalledTimes(1);
  });
});
