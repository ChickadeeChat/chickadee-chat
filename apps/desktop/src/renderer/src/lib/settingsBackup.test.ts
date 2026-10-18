// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND, type SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let exportSettings: typeof import('./settingsBackup').exportSettings;
let importSettings: typeof import('./settingsBackup').importSettings;
let readSetting: typeof import('./settings').readSetting;
let writeSettings: typeof import('./settings').writeSettings;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings } as unknown as typeof window.chickadee;
  ({ exportSettings, importSettings } = await import('./settingsBackup'));
  ({ readSetting, writeSettings } = await import('./settings'));
});

const LOUNGE: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], identityToken: 'tok-local' };

const backup = (settings: object): string =>
  JSON.stringify({ kind: SETTINGS_BACKUP_KIND, version: 1, exportedAt: '2026-10-18T00:00:00.000Z', settings });

beforeEach(() => {
  writeSettings({ ...resetSettingsPatch(), spaces: [LOUNGE] });
  saveSettings.mockClear();
});

describe('importSettings', () => {
  it('writes nothing from a file that is not JSON', () => {
    expect(importSettings('{ not json')).toBe('That file is not valid JSON.');
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('writes nothing from a file that is not a backup', () => {
    expect(importSettings(JSON.stringify({ kind: 'something-else', settings: { sfxVolume: 0.9 } }))).toBe(
      'That file is not a Chickadee settings backup.',
    );
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('applies what the backup carries, and says how much', () => {
    expect(importSettings(backup({ sfxVolume: 0.9, reactionsEnabled: false }))).toBe('Imported 2 settings.');
    expect(readSetting('sfxVolume')).toBe(0.9);
    expect(readSetting('reactionsEnabled')).toBe(false);
  });

  // A replaced record would lose its identityToken, and the server's binding
  // would then refuse the user their own Space.
  it("merges the backup's Spaces, keeping a known Space's local record and token", () => {
    importSettings(backup({ spaces: [{ id: 'space-1', name: 'Renamed', rooms: [] }, { id: 'space-3', name: 'Cellar', rooms: [] }] }));

    expect(readSetting('spaces')).toEqual([LOUNGE, { id: 'space-3', name: 'Cellar', rooms: [] }]);
  });
});

describe('exportSettings', () => {
  it('round-trips through importSettings, without the identity tokens', () => {
    writeSettings({ sfxVolume: 0.6, chatHistoryPersist: false });
    const text = exportSettings();
    expect(text).not.toContain('tok-local');

    writeSettings(resetSettingsPatch());
    importSettings(text);
    expect(readSetting('sfxVolume')).toBe(0.6);
    expect(readSetting('chatHistoryPersist')).toBe(false);
    expect(readSetting('spaces')).toEqual([LOUNGE]);
  });
});
