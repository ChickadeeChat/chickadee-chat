// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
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
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ exportSettings, importSettings, identityIn, adoptIdentity, ownedSpaceNames } = await import('./settingsBackup'));
  ({ readSetting, writeSettings, onSettingChange } = await import('./settings'));
});

const LOUNGE: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [] };

const backup = (settings: object): string =>
  JSON.stringify({ kind: SETTINGS_BACKUP_KIND, version: 1, exportedAt: '2026-10-18T00:00:00.000Z', settings });

beforeEach(() => {
  writeSettings({ ...resetSettingsPatch(), userId: 'u-test', spaces: [LOUNGE] });
  saveSettings.mockClear();
});

describe('importSettings', () => {
  it('writes nothing from a file that is not JSON', () => {
    expect(importSettings('{ not json')).toEqual({ ok: false, text: 'That file is not valid JSON.' });
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('writes nothing from a file that is not a backup', () => {
    expect(importSettings(JSON.stringify({ kind: 'something-else', settings: { sfxVolume: 0.9 } }))).toEqual({
      ok: false,
      text: 'That file is not a Chickadee settings backup.',
    });
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('writes nothing from a backup in a later format, and says to update', () => {
    expect(importSettings(JSON.stringify({ ...JSON.parse(backup({ sfxVolume: 0.9 })), version: 2 }))).toEqual({
      ok: false,
      text: 'That file is from a newer Chickadee. Update to import it.',
    });
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('applies what the backup carries, and says how much', () => {
    expect(importSettings(backup({ sfxVolume: 0.9, reactionsEnabled: false }))).toEqual({ ok: true, text: 'Imported 2 settings.' });
    expect(readSetting('sfxVolume')).toBe(0.9);
    expect(readSetting('reactionsEnabled')).toBe(false);
  });

  it("merges the backup's Spaces, keeping a known Space's local record", () => {
    importSettings(backup({ spaces: [{ id: 'space-1', name: 'Renamed', rooms: [] }, { id: 'space-3', name: 'Cellar', rooms: [] }] }));

    expect(readSetting('spaces')).toEqual([LOUNGE, { id: 'space-3', name: 'Cellar', rooms: [] }]);
  });
});

describe('an import whose setting effect throws', () => {
  it('still merges the backup\'s Spaces and returns its notice', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stop = onSettingChange('uiScale', (scale) => {
      if (scale !== 1) throw new Error('effect failed');
    });
    try {
      let notice: { ok: boolean; text: string } | undefined;
      expect(() => { notice = importSettings(backup({ uiScale: 1.2, spaces: [{ id: 'space-3', name: 'Cellar', rooms: [] }] })); }).not.toThrow();
      expect(notice?.ok).toBe(true);
      expect(notice?.text).toMatch(/^Imported/);
      expect(readSetting('spaces').map((sp) => sp.id)).toEqual(['space-1', 'space-3']);
      expect(quiet).toHaveBeenCalled();
    } finally {
      stop();
      quiet.mockRestore();
    }
  });
});

describe('moving an identity', () => {
  /** A real Ed25519 pair, as main mints one: the JWK `x` is the userId and `d` the key that signs as it. */
  const mint = async (): Promise<{ userId: string; identitySeed: string }> => {
    const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    return { userId: jwk.x!, identitySeed: jwk.d! };
  };

  // This PC as the one moving away.
  const moveFile = async (): Promise<{ text: string; old: { userId: string; identitySeed: string } }> => {
    const old = await mint();
    writeSettings(old);
    return { text: exportSettings(true), old };
  };

  it('is not offered by an ordinary backup, nor by a move file of this same identity', async () => {
    const { text } = await moveFile();
    expect(await identityIn(exportSettings())).toBeNull();
    expect(await identityIn(text)).toBeNull();
    expect(await identityIn('{ not json')).toBeNull();
  });

  it('is offered when the file holds another identity whose key signs as its userId', async () => {
    const { text, old } = await moveFile();
    writeSettings(await mint());

    expect(await identityIn(text)).toEqual({ userId: old.userId, key: old.identitySeed });
  });

  it('is not offered when the key in the file does not sign as its userId', async () => {
    const { text, old } = await moveFile();
    const other = await mint();
    writeSettings(other);
    const forged = JSON.parse(text) as { identity: { userId: string; key: string } };
    forged.identity.key = other.identitySeed;

    expect(forged.identity.userId).toBe(old.userId);
    expect(await identityIn(JSON.stringify(forged))).toBeNull();
  });

  it("makes the new PC the old one: its userId and the key that signs as it", async () => {
    const { text, old } = await moveFile();
    writeSettings(await mint());

    const identity = await identityIn(text);
    importSettings(text);
    adoptIdentity(identity!);

    expect(readSetting('userId')).toBe(old.userId);
    expect(readSetting('identitySeed')).toBe(old.identitySeed);
  });

  it("takes the old PC's host certificate with its identity, and keeps its own when the file has none", async () => {
    const mine = { cert: 'MINE', key: 'MINE-KEY', fp: 'M'.repeat(43) };
    const carried = { cert: 'OLD', key: 'OLD-KEY', fp: 'O'.repeat(43) };
    writeSettings({ hostTls: mine });
    adoptIdentity({ userId: 'U'.repeat(43), key: 'K'.repeat(43) });
    expect(readSetting('hostTls')).toEqual(mine);
    adoptIdentity({ userId: 'U'.repeat(43), key: 'K'.repeat(43), hostTls: carried });
    expect(readSetting('hostTls')).toEqual(carried);
  });

  it('names the Spaces this PC owns, which the move gives up', () => {
    writeSettings({ spaces: [{ ...LOUNGE, ownerId: 'u-test' }, { id: 'space-2', name: 'Cellar', rooms: [], ownerId: 'u-other' }] });
    expect(ownedSpaceNames()).toEqual(['Lounge']);
  });
});

describe('exportSettings', () => {
  it('round-trips through importSettings, without the identity', () => {
    writeSettings({ sfxVolume: 0.6, chatHistoryPersist: false });
    const text = exportSettings();
    expect(text).not.toContain(readSetting('identitySeed'));

    writeSettings(resetSettingsPatch());
    importSettings(text);
    expect(readSetting('sfxVolume')).toBe(0.6);
    expect(readSetting('chatHistoryPersist')).toBe(false);
    expect(readSetting('spaces')).toEqual([LOUNGE]);
  });
});
