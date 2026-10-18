// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import type { ChatMessage } from './chatTypes';
import { writeSetting, writeSettings } from './settings';
import { importSettings } from './settingsBackup';
import { speakChat, speakPresence } from './tts';
import { initVoices } from './voices';

vi.mock('./voices', async (original) => ({ ...(await original<typeof import('./voices')>()), initVoices: vi.fn() }));

const cancel = vi.fn();
const speak = vi.fn();

// jsdom has no speech API; an utterance only has to carry its text here.
Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
  configurable: true,
  value: class {
    voice = null;
    pitch = 1;
    onend = null;
    onerror = null;
    constructor(public text: string) {}
  },
});

beforeEach(() => {
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: { cancel, speak, paused: false, resume: vi.fn() },
  });
  writeSetting('status', 'online');
  writeSettings({
    chatTtsEnabled: true,
    chatTtsSpeakName: true,
    chatTtsSpeakOwnMessages: true,
    chatTtsSpeakWhenFocused: true,
    presenceTtsEnabled: true,
  });
  cancel.mockClear();
  speak.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const spoken = (): string[] => speak.mock.calls.map(([utterance]) => (utterance as { text: string }).text);

const theirs: ChatMessage = { id: 'm1', userId: 'user-ada', senderName: 'Ada', text: 'hello', at: 0, self: false };
const mine: ChatMessage = { ...theirs, id: 'm2', userId: 'user-me', senderName: 'Me', self: true };

describe('Do Not Disturb and read-aloud', () => {
  it("silences other people's messages and presence announcements", () => {
    writeSetting('status', 'dnd');
    speakChat(theirs);
    speakPresence('Ada joined the room.', '');
    expect(speak).not.toHaveBeenCalled();
  });

  it('still reads your own message aloud', () => {
    writeSetting('status', 'dnd');
    speakChat(mine);
    expect(spoken()).toEqual(['Me says: hello']);
  });

  it('reads other people aloud when not in Do Not Disturb', () => {
    speakChat(theirs);
    speakPresence('Ada joined the room.', '');
    expect(spoken()).toEqual(['Ada says: hello', 'Ada joined the room.']);
  });

  it('going Do Not Disturb stops what is speaking', () => {
    writeSetting('status', 'dnd');
    expect(cancel).toHaveBeenCalledTimes(1);
    writeSetting('status', 'online');
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('each kind of read-aloud answers to its own switches', () => {
  it('chat read-aloud off silences messages, not announcements', () => {
    writeSetting('chatTtsEnabled', false);
    speakChat(theirs);
    speakChat(mine);
    speakPresence('Ada joined the room.', '');
    expect(spoken()).toEqual(['Ada joined the room.']);
  });

  it('announcements off silences announcements, not messages', () => {
    writeSetting('presenceTtsEnabled', false);
    speakChat(theirs);
    speakPresence('Ada joined the room.', '');
    expect(spoken()).toEqual(['Ada says: hello']);
  });

  it('follows the own-message and focused-window switches', () => {
    writeSettings({ chatTtsSpeakOwnMessages: false, chatTtsSpeakWhenFocused: false });
    speakChat(mine);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    speakChat(theirs);
    expect(speak).not.toHaveBeenCalled();
  });

  it('reads the text alone with names off, and never an image-only post', () => {
    writeSetting('chatTtsSpeakName', false);
    speakChat(theirs);
    speakChat({ ...theirs, text: '' });
    expect(spoken()).toEqual(['hello']);
  });
});

describe('read-aloud setting effect', () => {
  it('stops what is speaking when turned off, from the toggle, Reset and Import', () => {
    writeSetting('chatTtsEnabled', true);
    cancel.mockClear();

    // The Settings toggle and the TTS keybind both write the key.
    writeSetting('chatTtsEnabled', false);
    expect(cancel).toHaveBeenCalledTimes(1);

    writeSetting('chatTtsEnabled', true);
    expect(cancel).toHaveBeenCalledTimes(1);
    writeSettings(resetSettingsPatch());
    expect(cancel).toHaveBeenCalledTimes(2);

    writeSetting('chatTtsEnabled', true);
    importSettings(
      JSON.stringify({
        kind: SETTINGS_BACKUP_KIND,
        version: 1,
        exportedAt: '2026-09-18T00:00:00.000Z',
        settings: { chatTtsEnabled: false },
      }),
    );
    expect(cancel).toHaveBeenCalledTimes(3);
  });
});

describe('voice warm-up', () => {
  it('runs when either read-aloud switch turns on', () => {
    writeSettings({ chatTtsEnabled: false, presenceTtsEnabled: false });
    vi.mocked(initVoices).mockClear();

    writeSetting('chatTtsEnabled', true);
    expect(initVoices).toHaveBeenCalledTimes(1);
    writeSetting('presenceTtsEnabled', true);
    expect(initVoices).toHaveBeenCalledTimes(2);
    writeSetting('presenceTtsEnabled', false);
    expect(initVoices).toHaveBeenCalledTimes(2);
  });
});
