import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sanitizePanelLayout } from '@chickadee/shared';
import { isIdentityPair, mintIdentity } from './identityLogic';
import { isHostTls, mintHostTls } from './hostTlsLogic';

/** A stored identity load keeps: the userId and the seed that signs as it. */
const ME = { ...mintIdentity(), hostTls: mintHostTls() };

/**
 * The settings writer against a real temp userData, with Electron faked: a save
 * lands in memory at once, and the disk sees at most one write a second.
 */

const env = vi.hoisted(() => ({ userData: '', writes: 0, locked: false }));

vi.mock('electron', () => ({ app: { getPath: () => env.userData, getVersion: () => '1.0.0' } }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    renameSync: (from: string, to: string) => {
      if (env.locked) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
      actual.renameSync(from, to);
    },
  };
});

vi.mock('./atomicWrite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./atomicWrite')>();
  return {
    atomicWriteFileSync: (path: string, data: string) => {
      env.writes++;
      actual.atomicWriteFileSync(path, data);
    },
  };
});

const settingsFile = (): string => join(env.userData, 'settings.json');
const onDisk = (): Record<string, unknown> => JSON.parse(readFileSync(settingsFile(), 'utf8')) as Record<string, unknown>;

/** A fresh main process over a temp userData holding `stored`, as an object or raw text (none: a first launch), and `backup`, settings loaded. */
async function setup(stored?: object | string, backup?: object): Promise<typeof import('./settings')> {
  env.userData = mkdtempSync(join(tmpdir(), 'chickadee-settings-'));
  env.writes = 0;
  if (stored !== undefined) writeFileSync(settingsFile(), typeof stored === 'string' ? stored : JSON.stringify(stored));
  if (backup) writeFileSync(`${settingsFile()}.bak`, JSON.stringify(backup));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.resetModules();
  const settings = await import('./settings');
  settings.loadSettings();
  return settings;
}

afterEach(() => {
  env.locked = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(env.userData, { recursive: true, force: true });
});

describe('a settings file that cannot be read', () => {
  const setAside = (): string[] =>
    readdirSync(env.userData)
      .filter((name) => name.includes('.damaged-'))
      .map((name) => readFileSync(join(env.userData, name), 'utf8'));

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('stamps every save with the version that wrote it', async () => {
    const { flushSettings, saveSettings } = await setup({ ...ME });
    saveSettings({ chatPanelWidth: 300 });
    flushSettings();
    expect(onDisk()).toMatchObject({ chatPanelWidth: 300, writtenBy: '1.0.0' });
  });

  it('backs up each good load', async () => {
    await setup({ ...ME, chatPanelWidth: 333 });
    expect(JSON.parse(readFileSync(`${settingsFile()}.bak`, 'utf8'))).toMatchObject({ ...ME, chatPanelWidth: 333 });
  });

  it('comes back from the last good load, with the identity it held, and needs no save to stay', async () => {
    const { getSettings } = await setup('not json', { ...ME, chatPanelWidth: 333 });

    expect(getSettings().userId).toBe(ME.userId);
    expect(getSettings().chatPanelWidth).toBe(333);
    expect(onDisk()).toMatchObject({ ...ME, chatPanelWidth: 333 });
    expect(setAside()).toEqual(['not json']);
  });

  it('starts fresh with no backup, and the save that follows leaves the damaged file alone', async () => {
    const { flushSettings, getSettings } = await setup('not json');
    flushSettings();

    expect(onDisk().userId).toBe(getSettings().userId);
    expect(getSettings().userId).not.toBe('');
    expect(setAside()).toEqual(['not json']);
  });

  it.each([
    ['a bare array', '[]'],
    ['a bare value', '7'],
    ['null', 'null'],
  ])('takes %s for damage rather than a first launch', async (_what, text) => {
    const { getSettings } = await setup(text, { ...ME });
    expect(getSettings().userId).toBe(ME.userId);
    expect(setAside()).toEqual([text]);
  });

  it('writes nothing this run when the file could not be moved aside, since it may be whole and only locked', async () => {
    env.locked = true;
    const { flushSettings, getSettings, saveSettings } = await setup('not json', { ...ME });
    saveSettings({ chatPanelWidth: 400 });
    flushSettings();
    vi.runAllTimers();

    expect(getSettings().chatPanelWidth).toBe(400);
    expect(env.writes).toBe(0);
    expect(readFileSync(settingsFile(), 'utf8')).toBe('not json');
  });
});

describe('the settings writer', () => {
  it('takes each save into memory at once and a stream of them to disk once a second', async () => {
    const { getSettings, saveSettings } = await setup({ ...ME });
    for (let px = 281; px <= 310; px++) {
      saveSettings({ chatPanelWidth: px });
      expect(getSettings().chatPanelWidth).toBe(px);
      vi.advanceTimersByTime(100);
    }

    // At 1 s, 2 s and 3 s: neither once per save nor held back until the stream stops.
    expect(env.writes).toBe(3);
    expect(onDisk()).toMatchObject({ ...ME, chatPanelWidth: 310 });
  });

  it('flushes what is pending at once, and only that', async () => {
    const { flushSettings, saveSettings } = await setup({ ...ME });
    flushSettings();
    expect(env.writes).toBe(0);

    saveSettings({ chatPanelWidth: 400 });
    flushSettings();
    expect(env.writes).toBe(1);
    expect(onDisk()).toMatchObject({ chatPanelWidth: 400 });

    vi.runAllTimers();
    flushSettings();
    expect(env.writes).toBe(1);
  });

  it('replaces a stored userId that has no matching identitySeed with a fresh pair', async () => {
    const { getSettings } = await setup({ userId: ME.userId });
    expect(getSettings().userId).not.toBe(ME.userId);
    expect(isIdentityPair(getSettings().userId, getSettings().identitySeed)).toBe(true);

    const other = mintIdentity();
    const mismatched = await setup({ userId: ME.userId, identitySeed: other.identitySeed });
    expect(mismatched.getSettings().userId).not.toBe(ME.userId);
    expect(isIdentityPair(mismatched.getSettings().userId, mismatched.getSettings().identitySeed)).toBe(true);
  });

  it('keeps a host certificate that checks out, and mints one for a missing or mismatched one', async () => {
    expect((await setup({ ...ME })).getSettings().hostTls).toEqual(ME.hostTls);
    for (const hostTls of [undefined, { ...ME.hostTls, fp: mintHostTls().fp }]) {
      const fresh = (await setup({ ...ME, hostTls })).getSettings().hostTls;
      expect(fresh.fp).not.toBe(ME.hostTls.fp);
      expect(isHostTls(fresh)).toBe(true);
    }
  });

  it("writes a first launch's minted userId", async () => {
    const { flushSettings, getSettings } = await setup();
    flushSettings();
    expect(onDisk().userId).toBe(getSettings().userId);
  });

  it('drops a stored key that is no longer a setting, so it is not saved again', async () => {
    const { flushSettings, getSettings, saveSettings } = await setup({ ...ME, chatPanelWidth: 333, retiredSetting: [] });
    expect(getSettings()).not.toHaveProperty('retiredSetting');
    expect(getSettings().chatPanelWidth).toBe(333);

    saveSettings({ chatPanelWidth: 400 });
    flushSettings();
    expect(onDisk()).not.toHaveProperty('retiredSetting');
    expect(onDisk().chatPanelWidth).toBe(400);
  });

  it('reads a value saved under an older type as the default, and keeps what a null default allows', async () => {
    const windowBounds = { x: 10, y: 20, width: 1280, height: 800 };
    const { getSettings } = await setup({ ...ME, noiseSuppression: true, windowBounds, customStatusExpiresAt: 5 });
    expect(getSettings().noiseSuppression).toBe('standard');
    expect(getSettings().windowBounds).toEqual(windowBounds);
    expect(getSettings().customStatusExpiresAt).toBe(5);
  });

  // A removed option would otherwise reach every reader, each left to guard it alone.
  it('reads a value outside its options as the default, and keeps one inside them', async () => {
    const { getSettings } = await setup({ ...ME, audioQuality: 'max', theme: 'neon', status: 'busy', videoQuality: 'saver' });
    expect(getSettings().audioQuality).toBe('high');
    expect(getSettings().theme).toBe('dark');
    expect(getSettings().status).toBe('online');
    expect(getSettings().videoQuality).toBe('saver');
  });

  it("keeps only the strings of a damaged file's emoji list", async () => {
    const { getSettings } = await setup({ ...ME, quickReactions: ['👍', { x: 1 }, null, 7, '🎉'] });
    expect(getSettings().quickReactions).toStrictEqual(['👍', '🎉']);
  });

  it("holds the renderer's saves to the same rule, so a save cannot keep what the next load would refuse", async () => {
    const { knownSettings } = await setup({ ...ME });
    const save = { theme: 'neon', vadReleaseMs: 50, chatPanelWidth: '300', retiredSetting: 1, quickReactions: ['a', 7], sfxVolume: 0.5 };
    expect(knownSettings(save)).toStrictEqual({ quickReactions: ['a'], sfxVolume: 0.5 });
    expect(knownSettings(null)).toStrictEqual({});
  });

  it('runs each object list through its sanitizer, so a junk entry never loads raw', async () => {
    const { knownSettings } = await setup({ ...ME });
    const space = { id: 'sp', name: 'Sp', rooms: [], pending: ['name'], roomsRev: 4 };
    const out = knownSettings({
      autoAcceptUsers: [null, { userId: 'a', displayName: 'A' }],
      trustedFolderViewers: [42],
      panelLayout: [null],
      spaces: [null, space],
    });
    expect(out.autoAcceptUsers).toStrictEqual([{ userId: 'a', displayName: 'A' }]);
    expect(out.trustedFolderViewers).toStrictEqual([]);
    expect(out.panelLayout).toStrictEqual(sanitizePanelLayout([]));
    expect(out.spaces).toStrictEqual([space]);
  });
});

describe('onSettingChange', () => {
  it('runs an effect once for a save carrying one or more of its keys', async () => {
    const { onSettingChange, saveSettings } = await setup({ ...ME });
    const effect = vi.fn();
    const off = onSettingChange(['uiScale', 'alwaysOnTop'], effect);
    saveSettings({ uiScale: 1.2, alwaysOnTop: true });
    expect(effect).toHaveBeenCalledOnce();
    off();
  });

  it('does not run for a save carrying none of its keys, nor on registering', async () => {
    const { onSettingChange, saveSettings } = await setup({ ...ME });
    const effect = vi.fn();
    const off = onSettingChange(['uiScale'], effect);
    expect(effect).not.toHaveBeenCalled();
    saveSettings({ chatPanelWidth: 300 });
    expect(effect).not.toHaveBeenCalled();
    off();
  });

  it('logs a throwing effect without stopping the next effect or the save', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { getSettings, onSettingChange, saveSettings } = await setup({ ...ME });
    const next = vi.fn();
    const offs = [
      onSettingChange(['chatPanelWidth'], () => {
        throw new Error('boom');
      }),
      onSettingChange(['chatPanelWidth'], next),
    ];
    saveSettings({ chatPanelWidth: 321 });
    expect(error).toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
    expect(getSettings().chatPanelWidth).toBe(321);
    offs.forEach((off) => off());
  });

  it('stops running after the returned function is called', async () => {
    const { onSettingChange, saveSettings } = await setup({ ...ME });
    const effect = vi.fn();
    onSettingChange(['uiScale'], effect)();
    saveSettings({ uiScale: 1.2 });
    expect(effect).not.toHaveBeenCalled();
  });
});
