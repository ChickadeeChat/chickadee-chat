// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSettingsBackup, resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import { writeSetting, writeSettings } from './settings';
import { speakChatMessage } from './tts';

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
  cancel.mockClear();
  speak.mockClear();
});

const spoken = (): string[] => speak.mock.calls.map(([utterance]) => (utterance as { text: string }).text);

describe('Do Not Disturb and read-aloud', () => {
  it("silences other people's messages and presence announcements", () => {
    writeSetting('status', 'dnd');
    speakChatMessage('Ada', 'hello');
    speakChatMessage('', 'Ada joined the room.', '', false);
    expect(speak).not.toHaveBeenCalled();
  });

  it('still reads your own message aloud', () => {
    writeSetting('status', 'dnd');
    speakChatMessage('Me', 'hello', '', true, true);
    expect(spoken()).toEqual(['Me says: hello']);
  });

  it('reads other people aloud when not in Do Not Disturb', () => {
    speakChatMessage('Ada', 'hello');
    expect(spoken()).toEqual(['Ada says: hello']);
  });

  it('going Do Not Disturb stops what is speaking', () => {
    writeSetting('status', 'dnd');
    expect(cancel).toHaveBeenCalledTimes(1);
    writeSetting('status', 'online');
    expect(cancel).toHaveBeenCalledTimes(1);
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
    const restored = readSettingsBackup({
      kind: SETTINGS_BACKUP_KIND,
      version: 1,
      exportedAt: '2026-09-18T00:00:00.000Z',
      settings: { chatTtsEnabled: false },
    });
    writeSettings(restored!);
    expect(cancel).toHaveBeenCalledTimes(3);
  });
});
