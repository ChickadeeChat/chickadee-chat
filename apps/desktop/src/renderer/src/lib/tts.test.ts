// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSettingsBackup, resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';
import { writeSetting, writeSettings } from './settings';
import './tts';

const cancel = vi.fn();

beforeEach(() => {
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { cancel } });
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
