// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import type { ChatMessage } from './chatTypes';
import { kittenVoice } from './kittenVoices';
import { readSetting, writeSetting, writeSettings } from './settings';
import { importSettings } from './settingsBackup';
import { cancelSpeech, previewVoice, speakChat, speakPresence, toggleReadAloud } from './tts';
import { loadVoices } from './voices';

vi.mock('./voices', async (original) => ({
  ...(await original<typeof import('./voices')>()),
  loadVoices: vi.fn(async () => []),
}));

const speechStatus = vi.hoisted(() => ({ current: null as { pack: { state: string }; engine?: string } | null }));
vi.mock('./speechStatus', () => ({ readSpeechStatus: () => speechStatus.current }));

const WINDOWS_VOICES = [
  { id: 'f', lang: 'en-US', gender: 'female' as const },
  { id: 'm', lang: 'en-US', gender: 'male' as const },
];

interface FakeSource {
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  onended: (() => void) | null;
}

const sources: FakeSource[] = [];
const ctx = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('./audioContext', () => ({
  getSharedAudioContext: () => ctx,
  getMasterBus: () => ({}),
}));

const synthesize = vi.fn();
const speech = { load: vi.fn(), prepare: vi.fn(), render: vi.fn() };
let played: Float32Array[] = [];

// Resolves after the queued microtasks and the awaited fakes have all run.
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const spoken = (): string[] => synthesize.mock.calls.map(([text]) => text as string);

beforeEach(() => {
  sources.length = 0;
  ctx.decodeAudioData = vi.fn().mockResolvedValue({});
  ctx.createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn() }));
  ctx.createBufferSource = vi.fn(() => {
    const src: FakeSource = {
      connect: vi.fn(),
      start: vi.fn(),
      // A real source fires onended after stop() too.
      stop: vi.fn(() => src.onended?.()),
      onended: null,
    };
    sources.push(src);
    return src;
  });
  played = [];
  ctx.createBuffer = vi.fn((_channels: number, length: number) => {
    const data = new Float32Array(length);
    played.push(data);
    return { getChannelData: () => data };
  });
  synthesize.mockReset();
  synthesize.mockResolvedValue(new Uint8Array([1, 2, 3]));
  speech.load.mockReset().mockResolvedValue(true);
  speech.prepare.mockReset().mockResolvedValue([
    { phonemes: 'a', length: 1 },
    { phonemes: 'b', length: 1 },
  ]);
  speech.render.mockReset().mockImplementation(async () => new Float32Array([0.5, 0.5]));
  speechStatus.current = { pack: { state: 'ready' } };
  vi.mocked(loadVoices).mockResolvedValue([]);
  window.chickadee = { tts: { voices: vi.fn().mockResolvedValue([]), synthesize }, speech } satisfies BridgeStub as unknown as typeof window.chickadee;
  writeSetting('status', 'online');
  writeSettings({
    chatTts: 'all',
    chatTtsSpeakName: true,
    chatTtsSpeakOwnMessages: true,
    chatTtsSpeakWhenFocused: true,
    presenceTtsEnabled: true,
    ttsRate: 1,
    chatTtsMutedUsers: [],
    chatTtsVoice: '',
  });
  cancelSpeech();
  sources.length = 0;
  synthesize.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const theirs: ChatMessage = { id: 'm1', userId: 'user-ada', senderName: 'Ada', text: 'hello', at: 0, self: false };
const mine: ChatMessage = { ...theirs, id: 'm2', userId: 'user-me', senderName: 'Me', self: true };

// Leaves one message's synthesis unresolved; `release` lets it finish.
async function inFlight(): Promise<() => Promise<void>> {
  let resolve!: (bytes: Uint8Array) => void;
  synthesize.mockReturnValueOnce(new Promise<Uint8Array>((r) => (resolve = r)));
  speakChat(mine);
  await flush();
  return async () => {
    resolve(new Uint8Array([1]));
    await flush();
  };
}

describe('Do Not Disturb and read-aloud', () => {
  it("silences other people's messages and presence announcements", async () => {
    writeSetting('status', 'dnd');
    speakChat(theirs);
    speakPresence('Ada joined the room.', '');
    await flush();
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('still reads your own message aloud', async () => {
    writeSetting('status', 'dnd');
    speakChat(mine);
    await flush();
    expect(spoken()).toEqual(['Me says: hello']);
  });

  it('reads other people aloud when not in Do Not Disturb', async () => {
    speakChat(theirs);
    speakPresence('Ada joined the room.', '');
    await flush();
    expect(spoken()).toEqual(['Ada says: hello', 'Ada joined the room.']);
  });

  it('says a listed word as its respelling in the name, the message and an announcement', async () => {
    writeSetting('pronunciations', [{ word: 'Xyrex', sayAs: 'zy rex' }]);
    speakChat({ ...theirs, senderName: 'Xyrex', text: "is Xyrex's mic on" });
    speakPresence('Xyrex joined the room.', '');
    await flush();
    expect(spoken()).toEqual(["zy rex says: is zy rex's mic on", 'zy rex joined the room.']);
    writeSetting('pronunciations', []);
  });

  it('a preview speaks the given text as it is', async () => {
    writeSetting('pronunciations', [{ word: 'rex', sayAs: 'wrecks' }]);
    previewVoice('', 'zy rex');
    await flush();
    expect(spoken()).toEqual(['zy rex']);
    writeSetting('pronunciations', []);
  });

  it('a preview reports its end when it has played, and when it is cut', async () => {
    const ended = vi.fn();
    previewVoice('', 'one', ended);
    await flush();
    expect(ended).not.toHaveBeenCalled();
    sources[0]!.onended!();
    await flush();
    expect(ended).toHaveBeenCalledTimes(1);

    const cut = vi.fn();
    previewVoice('', 'two', cut);
    await flush();
    cancelSpeech();
    await flush();
    expect(cut).toHaveBeenCalledTimes(1);
  });

  it('going Do Not Disturb stops what is speaking', async () => {
    const release = await inFlight();
    writeSetting('status', 'dnd');
    await release();
    expect(sources).toHaveLength(0);
  });
});

describe('each kind of read-aloud answers to its own switches', () => {
  it('chat read-aloud off silences messages, not announcements', async () => {
    writeSetting('chatTts', 'off');
    speakChat(theirs);
    speakChat(mine);
    speakPresence('Ada joined the room.', '');
    await flush();
    expect(spoken()).toEqual(['Ada joined the room.']);
  });

  it('announcements off silences announcements, not messages', async () => {
    writeSetting('presenceTtsEnabled', false);
    speakChat(theirs);
    speakPresence('Ada joined the room.', '');
    await flush();
    expect(spoken()).toEqual(['Ada says: hello']);
  });

  it('follows the own-message and focused-window switches', async () => {
    writeSettings({ chatTtsSpeakOwnMessages: false, chatTtsSpeakWhenFocused: false });
    speakChat(mine);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    speakChat(theirs);
    await flush();
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('synthesizes at the speaking rate, announcements and previews included', async () => {
    writeSetting('ttsRate', 1.5);
    speakChat(theirs);
    await flush();
    sources[0]!.onended!();
    speakPresence('Ada joined the room.', '');
    await flush();
    previewVoice('');
    await flush();
    expect(synthesize.mock.calls.map((c) => c[3])).toEqual([1.5, 1.5, 1.5]);
  });

  it('reads only lines that mention us under Mentions only', async () => {
    writeSetting('chatTts', 'mentions');
    speakChat(theirs);
    speakChat({ ...theirs, id: 'm3', text: '@Me hi' }, true);
    await flush();
    expect(spoken()).toEqual(['Ada says: @Me hi']);
  });

  it('reads everyone in the voice we chose to hear, announcements too, but not the Test of our own', async () => {
    vi.mocked(loadVoices).mockResolvedValue(WINDOWS_VOICES);
    writeSetting('chatTtsVoice', 'male');
    speakChat({ ...theirs, voicePreference: 'female' });
    await flush();
    sources[0]!.onended!();
    speakPresence('Ada joined the room.', 'female');
    await flush();
    sources[1]!.onended!();
    previewVoice('female');
    await flush();
    expect(synthesize.mock.calls.map((c) => c[1])).toEqual(['m', 'm', 'f']);
  });

  it('renders a voice pack voice in the speech host, leveled, and plays it as PCM', async () => {
    writeSettings({ chatTtsVoice: 'Rose', ttsRate: 1.5 });
    speakChat(theirs);
    await flush();
    expect(speech.prepare).toHaveBeenCalledWith('Ada says: hello');
    expect(speech.render.mock.calls.map((c) => [c[2], c[3]])).toEqual([
      ['Rose', 1.5],
      ['Rose', 1.5],
    ]);
    expect(synthesize).not.toHaveBeenCalled();
    expect(played).toHaveLength(1);
    expect(played[0]).toHaveLength(4);
    expect(played[0]![0]).toBeCloseTo(0.5 * 10 ** ((-20 - kittenVoice('Rose').rmsDb) / 20));
    expect(sources[0]!.start).toHaveBeenCalled();
  });

  it('renders the Custom voice as its recipe and levels it', async () => {
    writeSettings({ chatTtsVoice: 'Custom', customVoiceA: 'Bella', customVoiceB: 'Bruno', customVoiceBlend: 0.7 });
    speakChat(theirs);
    await flush();
    expect(speech.render.mock.calls[0]![2]).toBe('Bella*0.30+Bruno*0.70');
    expect(played[0]![0]).toBeCloseTo(0.5 * 10 ** ((-20 - kittenVoice('Custom').rmsDb) / 20));
  });

  it('asks a failed engine for nothing, so a broken pack forks no host per line', async () => {
    vi.mocked(loadVoices).mockResolvedValue(WINDOWS_VOICES);
    writeSetting('chatTtsVoice', 'Julian');
    speechStatus.current = { pack: { state: 'ready' }, engine: 'failed' };
    speakChat(theirs);
    await flush();
    expect(speech.load).not.toHaveBeenCalled();
    expect(synthesize.mock.calls.map((c) => c[1])).toEqual(['m']);
  });

  it('waits out a load in progress and speaks in the voice pack voice', async () => {
    writeSetting('chatTtsVoice', 'Julian');
    speechStatus.current = { pack: { state: 'ready' }, engine: 'loading' };
    speakChat(theirs);
    await flush();
    expect(speech.load).toHaveBeenCalledTimes(1);
    expect(speech.render).toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('falls back to a Windows voice of its gender without the engine or the pack', async () => {
    vi.mocked(loadVoices).mockResolvedValue(WINDOWS_VOICES);
    writeSetting('chatTtsVoice', 'Julian');
    speech.load.mockResolvedValue(false);
    speakChat(theirs);
    await flush();
    sources[0]!.onended!();
    speech.load.mockResolvedValue(true);
    speechStatus.current = { pack: { state: 'missing' } };
    speakChat({ ...theirs, id: 'm3' });
    await flush();
    expect(speech.render).not.toHaveBeenCalled();
    expect(synthesize.mock.calls.map((c) => c[1])).toEqual(['m', 'm']);
  });

  it('skips a sender whose read-aloud we muted, never our own line', async () => {
    writeSetting('chatTtsMutedUsers', ['user-ada', 'user-me']);
    speakChat(theirs);
    speakChat({ ...theirs, id: 'm3', userId: 'user-bo', senderName: 'Bo' });
    speakChat(mine);
    await flush();
    for (const s of sources) s.onended?.();
    await flush();
    expect(spoken()).toEqual(['Bo says: hello', 'Me says: hello']);
  });

  it('turns the toggle key back on to the mode it turned off', () => {
    writeSetting('chatTts', 'mentions');
    toggleReadAloud();
    expect(readSetting('chatTts')).toBe('off');
    toggleReadAloud();
    expect(readSetting('chatTts')).toBe('mentions');
  });

  it('says a link as its domain before the length cap', async () => {
    speakChat({ ...theirs, text: `look https://www.example.com/${'a'.repeat(400)} ok` });
    await flush();
    expect(spoken()).toEqual(['Ada says: look example dot com ok']);
  });

  it('reads the text alone with names off, and never an image-only post', async () => {
    writeSetting('chatTtsSpeakName', false);
    speakChat(theirs);
    speakChat({ ...theirs, text: '' });
    await flush();
    expect(spoken()).toEqual(['hello']);
  });
});

describe('read-aloud setting effect', () => {
  it('stops what is speaking when turned off, from the toggle, Reset and Import', async () => {
    // The Settings toggle and the TTS keybind both write the key.
    let release = await inFlight();
    writeSetting('chatTts', 'off');
    await release();
    expect(sources).toHaveLength(0);

    writeSetting('chatTts', 'all');
    release = await inFlight();
    writeSettings(resetSettingsPatch());
    await release();
    expect(sources).toHaveLength(0);

    writeSetting('chatTts', 'all');
    release = await inFlight();
    importSettings(
      JSON.stringify({
        kind: SETTINGS_BACKUP_KIND,
        version: 1,
        exportedAt: '2026-09-18T00:00:00.000Z',
        settings: { chatTts: 'off' },
      }),
    );
    await release();
    expect(sources).toHaveLength(0);
  });
});

describe('playback queue', () => {
  it('plays messages in arrival order, the next only after the previous ends', async () => {
    speakChat(theirs);
    speakChat({ ...theirs, id: 'm3', text: 'again' });
    await flush();
    expect(sources).toHaveLength(1);
    expect(sources[0].start).toHaveBeenCalledTimes(1);

    sources[0].onended!();
    await flush();
    expect(sources).toHaveLength(2);
    expect(sources[1].start).toHaveBeenCalledTimes(1);
    expect(spoken()).toEqual(['Ada says: hello', 'Ada says: again']);
  });

  it('never plays a message cancelled while its synthesis is in flight', async () => {
    const release = await inFlight();
    cancelSpeech();
    await release();
    expect(sources).toHaveLength(0);
  });

  it('stops the current source on cancel and lets the queue move on', async () => {
    speakChat(theirs);
    await flush();
    cancelSpeech();
    expect(sources[0].stop).toHaveBeenCalledTimes(1);

    speakChat(theirs);
    await flush();
    expect(sources).toHaveLength(2);
  });

  it('keeps three lines waiting, dropping the oldest, never the one playing', async () => {
    for (const text of ['1', '2', '3', '4', '5']) speakChat({ ...theirs, id: text, text });
    await flush();
    for (let i = 0; i < 4; i += 1) {
      sources[i]!.onended!();
      await flush();
    }
    expect(spoken()).toEqual(['Ada says: 1', 'Ada says: 3', 'Ada says: 4', 'Ada says: 5']);
  });

  it('synthesizes only the next line while one plays', async () => {
    for (const text of ['1', '2', '3']) speakChat({ ...theirs, id: text, text });
    await flush();
    expect(spoken()).toEqual(['Ada says: 1', 'Ada says: 2']);
  });
});

describe('window focus', () => {
  it('stops what is speaking only while speak-when-focused is off', async () => {
    speakPresence('Ada joined', '');
    await flush();
    window.dispatchEvent(new Event('focus'));
    expect(sources[0]!.stop).not.toHaveBeenCalled();

    writeSetting('chatTtsSpeakWhenFocused', false);
    window.dispatchEvent(new Event('focus'));
    expect(sources[0]!.stop).toHaveBeenCalledTimes(1);
  });
});

describe('voice warm-up', () => {
  it('runs when either read-aloud switch turns on', () => {
    writeSettings({ chatTts: 'off', presenceTtsEnabled: false });
    vi.mocked(loadVoices).mockClear();

    writeSetting('chatTts', 'all');
    expect(loadVoices).toHaveBeenCalledTimes(1);
    writeSetting('presenceTtsEnabled', true);
    expect(loadVoices).toHaveBeenCalledTimes(2);
    writeSetting('presenceTtsEnabled', false);
    expect(loadVoices).toHaveBeenCalledTimes(2);
  });
});
