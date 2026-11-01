// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSettingsPatch, SETTINGS_BACKUP_KIND, type SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let exportSettings: typeof import('./settingsBackup').exportSettings;
let importSettings: typeof import('./settingsBackup').importSettings;
let identityIn: typeof import('./settingsBackup').identityIn;
let adoptIdentity: typeof import('./settingsBackup').adoptIdentity;
let ownedSpaceNames: typeof import('./settingsBackup').ownedSpaceNames;
let readSetting: typeof import('./settings').readSetting;
let writeSettings: typeof import('./settings').writeSettings;
let onSettingChange: typeof import('./settings').onSettingChange;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings } as unknown as typeof window.chickadee;
  ({ exportSettings, importSettings, identityIn, adoptIdentity, ownedSpaceNames } = await import('./settingsBackup'));
  ({ readSetting, writeSettings, onSettingChange } = await import('./settings'));
});

const LOUNGE: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], identityToken: 'tok-local' };

const backup = (settings: object): string =>
  JSON.stringify({ kind: SETTINGS_BACKUP_KIND, version: 1, exportedAt: '2026-10-18T00:00:00.000Z', settings });

beforeEach(() => {
  writeSettings({ ...resetSettingsPatch(), userId: 'u-test', spaces: [LOUNGE], removedSpaceIdentityTokens: {} });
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

// Bug: a throwing setting effect (Electron's webFrame.setZoomFactor throws for a factor <= 0, which an
// imported uiScale of 0 reaches) escapes writeSettings, so importSpaces never runs and no notice returns.
describe('an import whose setting effect throws', () => {
  it.fails('drops the backup\'s Spaces and throws instead of returning a notice', () => {
    const stop = onSettingChange('uiScale', (scale) => {
      if (scale <= 0) throw new Error("'zoomFactor' must be a double greater than 0.0");
    });
    try {
      let notice: string | undefined;
      expect(() => { notice = importSettings(backup({ uiScale: 0, spaces: [{ id: 'space-3', name: 'Cellar', rooms: [] }] })); }).not.toThrow();
      expect(notice).toMatch(/^Imported/);
      expect(readSetting('spaces').map((sp) => sp.id)).toEqual(['space-1', 'space-3']);
    } finally {
      stop();
    }
  });
});

describe('moving an identity', () => {
  const OLD_TOKEN = 'o'.repeat(36);
  const GONE_TOKEN = 'g'.repeat(36);
  const NEW_PC_TOKEN = 'n'.repeat(36);

  // This PC as the one moving away: u-test, a token for the Lounge and one for a Space it left.
  const moveFile = (): string => {
    writeSettings({ spaces: [{ ...LOUNGE, identityToken: OLD_TOKEN }], removedSpaceIdentityTokens: { 'space-gone': GONE_TOKEN } });
    return exportSettings(true);
  };

  it('is not offered by an ordinary backup, nor by a move file of this same identity', () => {
    expect(identityIn(exportSettings())).toBeNull();
    expect(identityIn(moveFile())).toBeNull();
    expect(identityIn('{ not json')).toBeNull();
  });

  it("makes the new PC the old one: its userId, and its tokens winning over the new PC's own", () => {
    const text = moveFile();
    // The new PC, which already joined the Lounge as someone else.
    writeSettings({ userId: 'u-new', spaces: [{ ...LOUNGE, identityToken: NEW_PC_TOKEN }], removedSpaceIdentityTokens: {} });

    const identity = identityIn(text);
    expect(identity?.userId).toBe('u-test');
    importSettings(text);
    adoptIdentity(identity!);

    expect(readSetting('userId')).toBe('u-test');
    expect(readSetting('spaces').map((sp) => sp.identityToken)).toEqual([OLD_TOKEN]);
    expect(readSetting('removedSpaceIdentityTokens')).toEqual({ 'space-gone': GONE_TOKEN });
  });

  it('names the Spaces this PC owns, which the move gives up', () => {
    writeSettings({ spaces: [{ ...LOUNGE, ownerId: 'u-test' }, { id: 'space-2', name: 'Cellar', rooms: [], ownerId: 'u-other' }] });
    expect(ownedSpaceNames()).toEqual(['Lounge']);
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
