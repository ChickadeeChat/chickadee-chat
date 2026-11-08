// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Fn = () => void;
const env = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  handlers: {} as Record<string, ((v: unknown) => void)[]>,
  room: null as string | null,
  roomListeners: new Set<() => void>(),
  deafened: false,
  muted: false,
  mic: { id: 'mic' } as object | null,
  status: null as { pack: { state: string }; engine: string } | null,
  statusListeners: new Set<() => void>(),
  deafListeners: new Set<() => void>(),
  input: null as object | null,
  monitor: null as object | null,
  ctx: null as object | null,
  cancelSpeech: vi.fn(),
}));

vi.mock('./settings', () => ({
  readSetting: (key: string) => env.settings[key],
  onSettingChange: (key: string, fn: (v: unknown) => void) => {
    (env.handlers[key] ??= []).push(fn);
  },
}));
vi.mock('./currentRoom', () => ({
  readCurrentRoom: () => env.room,
  subscribeCurrentRoom: (l: Fn) => {
    env.roomListeners.add(l);
    return () => env.roomListeners.delete(l);
  },
}));
vi.mock('./deafen', () => ({
  readDeafened: () => env.deafened,
  useDeafened: () => env.deafened,
  subscribeDeafened: (l: Fn) => {
    env.deafListeners.add(l);
    return () => env.deafListeners.delete(l);
  },
}));
vi.mock('./mute', () => ({ readMuted: () => env.muted, useMuted: () => env.muted }));
vi.mock('./localCapture', () => ({
  voiceInput: () => env.input,
  readLocalCapture: () => ({ mic: env.mic }),
  useLocalCapture: (select: (c: { mic: object | null }) => unknown) => select({ mic: env.mic }),
}));
vi.mock('../hooks/useSetting', () => ({ useSetting: (key: string) => [env.settings[key], vi.fn()] }));
vi.mock('../hooks/useCurrentRoom', () => ({ useCurrentRoom: () => env.room }));
vi.mock('./speechStatus', () => ({
  readSpeechStatus: () => env.status,
  useSpeechStatus: (select: (s: typeof env.status) => unknown) => select(env.status),
  subscribeSpeechStatus: (l: Fn) => {
    env.statusListeners.add(l);
    return () => env.statusListeners.delete(l);
  },
}));
vi.mock('./tts', () => ({ ttsMonitor: () => env.monitor, cancelSpeech: env.cancelSpeech }));
vi.mock('./audioContext', () => ({ getSharedAudioContext: () => env.ctx }));
vi.mock('./chatCommands', () => ({ meAction: (t: string) => /^\/me\s+(\S[\s\S]*)$/i.exec(t)?.[1] ?? null }));

const sample = (frames = 2400): Float32Array => new Float32Array(frames); // 0.1 s at 24 kHz

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

interface Source {
  buffer: { duration: number };
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  onended: (() => void) | null;
}

let sources: Source[];
let played: Float32Array[];
const speech = { load: vi.fn(), prepare: vi.fn(), render: vi.fn(), unload: vi.fn() };

function fakeCtx() {
  return {
    currentTime: 0,
    createBuffer: (_ch: number, length: number, rate: number) => {
      const data = new Float32Array(length);
      played.push(data);
      return { duration: length / rate, getChannelData: () => data };
    },
    createBufferSource: () => {
      const src: Source = { buffer: { duration: 0 }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null };
      sources.push(src);
      return src;
    },
  };
}

/** A fresh module over a fake world; `room` null starts out of a room. */
async function boot({ room = 'r' as string | null, speakForMe = true, pack = 'ready', engine = 'loaded' } = {}) {
  vi.resetModules();
  env.handlers = {};
  env.roomListeners.clear();
  env.deafListeners.clear();
  env.statusListeners.clear();
  env.settings = { speakForMe, speakForMeVoice: 'Julian', speakForMeRate: 1, speakForMeOnlyMuted: false, speakForMeHearSelf: true, pronunciations: [] };
  env.room = room;
  env.deafened = false;
  env.muted = false;
  env.mic = { id: 'mic' };
  env.status = { pack: { state: pack }, engine };
  speech.load.mockResolvedValue(true);
  const out = { ...(await import('./voiceOut')), ...(await import('../hooks/useSpeakForMeState')) };
  const transmit = await import('./transmit');
  await vi.advanceTimersByTimeAsync(0);
  // What the import itself asked for is not under test.
  speech.load.mockClear();
  speech.unload.mockClear();
  return {
    ...out,
    transmitting: transmit.readTransmitting,
    setRoom: (next: string | null) => {
      env.room = next;
      env.roomListeners.forEach((l) => l());
    },
    setDeafened: (on: boolean) => {
      env.deafened = on;
      env.deafListeners.forEach((l) => l());
    },
    setSpeakForMe: (on: boolean) => {
      env.settings.speakForMe = on;
      env.handlers.speakForMe?.forEach((h) => h(on));
    },
    setStatus: (pack: string, engine: string) => {
      env.status = { pack: { state: pack }, engine };
      env.statusListeners.forEach((l) => l());
    },
  };
}

/** Lets timers and the promises behind them run for `ms`. */
const run = async (ms: number): Promise<void> => {
  for (let i = 0; i < ms / 10; i += 1) await vi.advanceTimersByTimeAsync(10);
};

beforeEach(() => {
  vi.useFakeTimers();
  sources = [];
  played = [];
  env.input = { id: 'input' };
  env.monitor = { id: 'monitor' };
  env.ctx = fakeCtx();
  for (const fn of Object.values(speech)) fn.mockReset();
  speech.unload.mockResolvedValue(undefined);
  speech.prepare.mockImplementation(async () => [{ phonemes: 'a', length: 1 }]);
  speech.render.mockImplementation(async () => sample());
  (window as unknown as { chickadee: unknown }).chickadee = { speech };
});

afterEach(() => {
  vi.useRealTimers();
});

describe('voiceable', () => {
  it('holds when everything is in place', async () => {
    const v = await boot();
    expect(v.voiceable('hello')).toBe(true);
  });

  it('is false for each rule on its own', async () => {
    const v = await boot();
    env.settings.speakForMe = false;
    expect(v.voiceable('hello')).toBe(false);
    env.settings.speakForMe = true;
    env.room = null;
    expect(v.voiceable('hello')).toBe(false);
    env.room = 'r';
    env.deafened = true;
    expect(v.voiceable('hello')).toBe(false);
    env.deafened = false;
    env.input = null;
    expect(v.voiceable('hello')).toBe(false);
    env.input = {};
    expect(v.voiceable('   ')).toBe(false);
    expect(v.voiceable('/me waves')).toBe(false);
    expect(v.voiceable('hello')).toBe(true);
  });

  it('with only-while-muted, speaks when muted or without a mic and not otherwise', async () => {
    const v = await boot();
    env.settings.speakForMeOnlyMuted = true;
    env.muted = true;
    expect(v.voiceable('hello')).toBe(true);
    env.muted = false;
    expect(v.voiceable('hello')).toBe(false);
    env.mic = null;
    expect(v.voiceable('hello')).toBe(true);
  });

  it('is false while the engine is not loaded', async () => {
    for (const engine of ['idle', 'loading', 'failed']) {
      const v = await boot({ engine });
      expect(v.voiceable('hello')).toBe(false);
    }
  });
});

describe('the queue', () => {
  it('keeps three pending and drops the oldest, never the one playing', async () => {
    const v = await boot();
    const first = deferred<{ phonemes: string; length: number }[]>();
    speech.prepare.mockImplementationOnce(() => first.promise);
    for (const t of ['a', 'b', 'c', 'd', 'e']) v.enqueueVoiced(t);
    first.resolve([{ phonemes: 'a', length: 1 }]);
    await run(2000);
    expect(speech.prepare.mock.calls.map((c) => c[0])).toEqual(['a', 'c', 'd', 'e']);
  });

  it('plays lines in order, chunks back to back', async () => {
    const v = await boot();
    speech.prepare.mockImplementation(async () => [
      { phonemes: 'a', length: 1 },
      { phonemes: 'b', length: 1 },
    ]);
    v.enqueueVoiced('one');
    v.enqueueVoiced('two');
    await run(1000);
    const starts = sources.map((s) => s.start.mock.calls[0]![0] as number);
    expect(starts).toHaveLength(4);
    starts.forEach((t, i) => expect(t).toBeCloseTo(0.05 + i * 0.1, 5));
  });

  it('mixes each line at its voice level into the call and into our ear', async () => {
    const v = await boot();
    speech.render.mockImplementation(async () => new Float32Array([0.5]));
    v.enqueueVoiced('hello');
    await run(200);
    expect(played[0]![0]).toBeCloseTo(0.5 * 10 ** ((-20 + 18.0) / 20), 5);
    expect(sources[0]!.connect).toHaveBeenCalledWith(env.input);
    expect(sources[0]!.connect).toHaveBeenCalledWith(env.monitor);
    expect(speech.render).toHaveBeenCalledWith('a', 1, 'Julian', 1);
  });

  it('renders at the rate setting', async () => {
    const v = await boot();
    env.settings.speakForMeRate = 1.2;
    v.enqueueVoiced('hello');
    await run(200);
    expect(speech.render).toHaveBeenCalledWith('a', 1, 'Julian', 1.2);
  });

  it('renders the Custom voice as its recipe, in the call and in a preview', async () => {
    const v = await boot();
    Object.assign(env.settings, { speakForMeVoice: 'Custom', customVoiceA: 'Kiki', customVoiceB: 'Hugo', customVoiceBlend: 0.25 });
    v.enqueueVoiced('hello');
    await run(200);
    expect(speech.render).toHaveBeenCalledWith('a', 1, 'Kiki*0.75+Hugo*0.25', 1);
    speech.render.mockClear();
    await v.previewKittenVoice('Custom');
    expect(speech.render).toHaveBeenCalledWith('a', 1, 'Kiki*0.75+Hugo*0.25', 1);
  });

  it('connects no monitor when hearing our own messages is off', async () => {
    const v = await boot();
    env.settings.speakForMeHearSelf = false;
    v.enqueueVoiced('hello');
    await run(200);
    expect(sources[0]!.connect).toHaveBeenCalledWith(env.input);
    expect(sources[0]!.connect).not.toHaveBeenCalledWith(env.monitor);
  });

  it('takes each chunk out of the graph as it ends, not before', async () => {
    const v = await boot();
    speech.prepare.mockImplementation(async () => [
      { phonemes: 'a', length: 1 },
      { phonemes: 'b', length: 1 },
    ]);
    v.enqueueVoiced('one');
    await run(200);
    expect(sources).toHaveLength(2);
    sources[0]!.onended?.();
    expect(sources[0]!.disconnect).toHaveBeenCalled();
    expect(sources[1]!.disconnect).not.toHaveBeenCalled();
  });

  it('drops a render that resolves after a cancel', async () => {
    const v = await boot();
    const render = deferred<Float32Array>();
    speech.render.mockImplementationOnce(() => render.promise);
    v.enqueueVoiced('hello');
    await run(50);
    v.cancelVoiced();
    render.resolve(sample());
    await run(500);
    expect(sources).toHaveLength(0);
    expect(v.transmitting()).toBe(false);
  });
});

describe('cancelling', () => {
  const playing = async () => {
    const v = await boot();
    v.enqueueVoiced('hello');
    await run(100);
    expect(sources).toHaveLength(1);
    expect(v.transmitting()).toBe(true);
    return v;
  };

  it('on a room change, keeping the engine', async () => {
    const v = await playing();
    v.setRoom('other');
    expect(sources[0]!.stop).toHaveBeenCalled();
    expect(v.transmitting()).toBe(false);
    expect(speech.unload).not.toHaveBeenCalled();
  });

  it('on deafen', async () => {
    const v = await playing();
    v.setDeafened(true);
    expect(sources[0]!.stop).toHaveBeenCalled();
    expect(v.transmitting()).toBe(false);
  });

  it('when speak for me turns off', async () => {
    const v = await playing();
    v.setSpeakForMe(false);
    expect(sources[0]!.stop).toHaveBeenCalled();
    expect(v.transmitting()).toBe(false);
    expect(speech.unload).toHaveBeenCalled();
  });

  it('on cancelVoiced, also clearing what is pending', async () => {
    const v = await playing();
    v.enqueueVoiced('later');
    v.cancelVoiced();
    expect(sources[0]!.stop).toHaveBeenCalled();
    expect(v.transmitting()).toBe(false);
    await run(500);
    expect(sources).toHaveLength(1);
  });
});

describe('the speaking ring', () => {
  it('lights when the first chunk starts and drops 300 ms after the last ends', async () => {
    const v = await boot();
    v.enqueueVoiced('hello');
    await run(20);
    expect(v.transmitting()).toBe(false);
    await run(40);
    expect(v.transmitting()).toBe(true);
    // The chunk ends 150 ms in, so the ring drops at 450 ms.
    await run(380);
    expect(v.transmitting()).toBe(true);
    await run(40);
    expect(v.transmitting()).toBe(false);
  });

  it('holds across a gap between chunks', async () => {
    const v = await boot();
    const second = deferred<Float32Array>();
    speech.prepare.mockImplementation(async () => [
      { phonemes: 'a', length: 1 },
      { phonemes: 'b', length: 1 },
    ]);
    speech.render.mockImplementationOnce(async () => sample()).mockImplementationOnce(() => second.promise);
    v.enqueueVoiced('hello');
    await run(400);
    expect(v.transmitting()).toBe(true);
    second.resolve(sample());
    await run(300);
    expect(v.transmitting()).toBe(true);
    await run(400);
    expect(v.transmitting()).toBe(false);
  });
});

describe('the engine', () => {
  it('loads on joining while enabled and unloads on leaving', async () => {
    const v = await boot({ room: null, engine: 'idle' });
    expect(speech.load).not.toHaveBeenCalled();
    v.setRoom('r');
    expect(speech.load).toHaveBeenCalledTimes(1);
    await run(0);
    v.setRoom(null);
    expect(speech.unload).toHaveBeenCalledTimes(1);
    expect(v.voiceable('hello')).toBe(false);
  });

  it('does not load while disabled, and loads when enabled in a room', async () => {
    const v = await boot({ speakForMe: false, engine: 'idle' });
    expect(speech.load).not.toHaveBeenCalled();
    v.setSpeakForMe(true);
    expect(speech.load).toHaveBeenCalledTimes(1);
  });

  it('loads when the pack becomes ready while wanted, and not on progress', async () => {
    const v = await boot({ pack: 'missing', engine: 'idle' });
    v.setStatus('downloading', 'idle');
    v.setStatus('downloading', 'idle');
    expect(speech.load).not.toHaveBeenCalled();
    v.setStatus('ready', 'idle');
    expect(speech.load).toHaveBeenCalledTimes(1);
    v.setStatus('ready', 'loading');
    expect(speech.load).toHaveBeenCalledTimes(1);
  });

  it('leaves a failed engine alone until the next join', async () => {
    const v = await boot({ engine: 'loaded' });
    v.setStatus('ready', 'failed');
    expect(speech.load).not.toHaveBeenCalled();
    v.setRoom(null);
    v.setRoom('r');
    expect(speech.load).toHaveBeenCalledTimes(1);
  });

  it('holds the engine out of a room for a voice pack read-aloud voice, while read-aloud can speak', async () => {
    await boot({ room: null, speakForMe: false, engine: 'idle' });
    const set = (key: string, value: unknown): void => {
      env.settings[key] = value;
      env.handlers[key]?.forEach((h) => h(value));
    };
    Object.assign(env.settings, { chatEnabled: true, chatTts: 'all', presenceTtsEnabled: false });
    set('chatTtsVoice', 'male');
    expect(speech.load).not.toHaveBeenCalled();
    set('chatTtsVoice', 'Rose');
    expect(speech.load).toHaveBeenCalledTimes(1);
    speech.unload.mockClear();
    set('chatTts', 'off');
    expect(speech.unload).toHaveBeenCalledTimes(1);
    set('presenceTtsEnabled', true);
    expect(speech.load).toHaveBeenCalledTimes(2);
  });
});

describe('pronunciations', () => {
  it('reach the engine as the respelling', async () => {
    const v = await boot();
    env.settings.pronunciations = [{ word: 'Xyrex', sayAs: 'zy rex' }];
    v.enqueueVoiced("is Xyrex's mic on");
    await run(500);
    expect(speech.prepare.mock.calls.map((c) => c[0])).toEqual(["is zy rex's mic on"]);
  });

  it('apply after a link becomes its domain', async () => {
    const v = await boot();
    env.settings.pronunciations = [{ word: 'Xyrex', sayAs: 'zy rex' }];
    v.enqueueVoiced('see https://www.xyrex.com/clip');
    await run(500);
    expect(speech.prepare.mock.calls.map((c) => c[0])).toEqual(['see zy rex dot com']);
  });
});

describe('previewKittenVoice', () => {
  it('speaks the given text instead of the sample', async () => {
    const v = await boot({ speakForMe: false });
    await v.previewKittenVoice('Rose', 'zy rex');
    expect(speech.prepare).toHaveBeenCalledWith('zy rex');
  });

  it('plays to our ear only, in the chosen voice', async () => {
    const v = await boot({ speakForMe: false });
    await v.previewKittenVoice('Rose');
    expect(speech.render).toHaveBeenCalledWith('a', 1, 'Rose', 1);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.connect).toHaveBeenCalledWith(env.monitor);
    expect(sources[0]!.connect).not.toHaveBeenCalledWith(env.input);
    expect(v.transmitting()).toBe(false);
  });

  it('plays at the level a real line plays, so a Test does not mislead', async () => {
    const v = await boot({ speakForMe: false });
    speech.render.mockImplementation(async () => new Float32Array([0.5]));
    await v.previewKittenVoice('Rose');
    expect(played[0]![0]).toBeCloseTo(0.5 * 10 ** ((-20 + 21.6) / 20), 5);
  });

  it('still plays to our ear with hearing our own messages off, at the rate setting', async () => {
    const v = await boot({ speakForMe: false });
    env.settings.speakForMeHearSelf = false;
    env.settings.speakForMeRate = 0.9;
    await v.previewKittenVoice('Rose');
    expect(speech.render).toHaveBeenCalledWith('a', 1, 'Rose', 0.9);
    expect(sources[0]!.connect).toHaveBeenCalledWith(env.monitor);
  });

  it('unloads the engine afterwards when it is not wanted, and keeps it when wanted', async () => {
    const off = await boot({ speakForMe: false });
    await off.previewKittenVoice('Rose');
    expect(speech.unload).toHaveBeenCalledTimes(1);

    speech.unload.mockClear();
    const on = await boot();
    await on.previewKittenVoice('Rose');
    expect(speech.unload).not.toHaveBeenCalled();
  });

  it('stops on the stop key, beside both queues', async () => {
    const v = await boot({ speakForMe: false });
    await v.previewKittenVoice('Rose');
    v.stopAllSpeech();
    expect(sources[0]!.stop).toHaveBeenCalled();
    expect(env.cancelSpeech).toHaveBeenCalled();
  });

  it('interrupts a previous preview', async () => {
    const v = await boot({ speakForMe: false });
    await v.previewKittenVoice('Rose');
    await v.previewKittenVoice('Julian');
    expect(sources[0]!.stop).toHaveBeenCalled();
  });

  it('reports its end once the last chunk has played', async () => {
    const v = await boot({ speakForMe: false });
    speech.prepare.mockImplementation(async () => [
      { phonemes: 'a', length: 1 },
      { phonemes: 'b', length: 1 },
    ]);
    const onEnd = vi.fn();
    await v.previewKittenVoice('Rose', undefined, undefined, onEnd);
    expect(onEnd).not.toHaveBeenCalled();
    sources[1]!.onended!();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('stopped mid-render, reports its end and still unloads an engine nobody wants', async () => {
    const v = await boot({ speakForMe: false });
    const pcm = deferred<Float32Array>();
    speech.render.mockImplementation(() => pcm.promise);
    const onEnd = vi.fn();
    const done = v.previewKittenVoice('Rose', undefined, undefined, onEnd);
    await run(10);
    v.stopKittenPreview();
    pcm.resolve(sample());
    await done;
    expect(sources).toHaveLength(0);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(speech.unload).toHaveBeenCalledTimes(1);
  });
});

describe('useSpeakForMeState', () => {
  it('is on whenever enabled, while the engine loads too', async () => {
    for (const engine of ['idle', 'loading', 'loaded']) {
      const v = await boot({ engine });
      expect(renderHook(() => v.useSpeakForMeState()).result.current).toBe('on');
    }
  });

  it('is null once the engine failed', async () => {
    const v = await boot({ engine: 'failed' });
    expect(renderHook(() => v.useSpeakForMeState()).result.current).toBeNull();
  });

  it('is off when the setting is off', async () => {
    const v = await boot({ speakForMe: false });
    expect(renderHook(() => v.useSpeakForMeState()).result.current).toBe('off');
  });

  it('is null where the icon cannot apply', async () => {
    const v = await boot();
    const state = (): string | null => renderHook(() => v.useSpeakForMeState()).result.current;
    env.status = { pack: { state: 'missing' }, engine: 'idle' };
    expect(state()).toBeNull();
    env.status = { pack: { state: 'ready' }, engine: 'loaded' };
    env.room = null;
    expect(state()).toBeNull();
    env.room = 'r';
    env.deafened = true;
    expect(state()).toBeNull();
    env.deafened = false;
    env.settings.speakForMeOnlyMuted = true;
    expect(state()).toBeNull();
    env.muted = true;
    expect(state()).toBe('on');
    env.muted = false;
    env.mic = null;
    expect(state()).toBe('on');
  });
});
