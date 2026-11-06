// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import type { ChatMessage } from './chatTypes';
import { writeSetting, writeSettings } from './settings';
import { importSettings } from './settingsBackup';
import { cancelSpeech, previewVoice, speakChat, speakPresence } from './tts';
import { loadVoices } from './voices';

vi.mock('./voices', async (original) => ({
  ...(await original<typeof import('./voices')>()),
  loadVoices: vi.fn(async () => []),
}));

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
  synthesize.mockReset();
  synthesize.mockResolvedValue(new Uint8Array([1, 2, 3]));
  window.chickadee = { tts: { voices: vi.fn().mockResolvedValue([]), synthesize } } as unknown as typeof window.chickadee;
  writeSetting('status', 'online');
  writeSettings({
    chatTtsEnabled: true,
    chatTtsSpeakName: true,
    chatTtsSpeakOwnMessages: true,
    chatTtsSpeakWhenFocused: true,
    presenceTtsEnabled: true,
    ttsRate: 1,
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

  it('going Do Not Disturb stops what is speaking', async () => {
    const release = await inFlight();
    writeSetting('status', 'dnd');
    await release();
    expect(sources).toHaveLength(0);
  });
});

describe('each kind of read-aloud answers to its own switches', () => {
  it('chat read-aloud off silences messages, not announcements', async () => {
    writeSetting('chatTtsEnabled', false);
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
    writeSetting('chatTtsEnabled', false);
    await release();
    expect(sources).toHaveLength(0);

    writeSetting('chatTtsEnabled', true);
    release = await inFlight();
    writeSettings(resetSettingsPatch());
    await release();
    expect(sources).toHaveLength(0);

    writeSetting('chatTtsEnabled', true);
    release = await inFlight();
    importSettings(
      JSON.stringify({
        kind: SETTINGS_BACKUP_KIND,
        version: 1,
        exportedAt: '2026-09-18T00:00:00.000Z',
        settings: { chatTtsEnabled: false },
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
    writeSettings({ chatTtsEnabled: false, presenceTtsEnabled: false });
    vi.mocked(loadVoices).mockClear();

    writeSetting('chatTtsEnabled', true);
    expect(loadVoices).toHaveBeenCalledTimes(1);
    writeSetting('presenceTtsEnabled', true);
    expect(loadVoices).toHaveBeenCalledTimes(2);
    writeSetting('presenceTtsEnabled', false);
    expect(loadVoices).toHaveBeenCalledTimes(2);
  });
});
