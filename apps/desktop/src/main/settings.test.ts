import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The settings writer against a real temp userData, with Electron faked: a save
 * lands in memory at once, and the disk sees at most one write a second.
 */

const env = vi.hoisted(() => ({ userData: '', writes: 0 }));

vi.mock('electron', () => ({ app: { getPath: () => env.userData } }));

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

/** A fresh main process over a temp userData holding `stored` (none: a first launch), settings loaded. */
async function setup(stored?: object): Promise<typeof import('./settings')> {
  env.userData = mkdtempSync(join(tmpdir(), 'chickadee-settings-'));
  env.writes = 0;
  if (stored) writeFileSync(settingsFile(), JSON.stringify(stored));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.resetModules();
  const settings = await import('./settings');
  settings.loadSettings();
  return settings;
}

afterEach(() => {
  vi.useRealTimers();
  rmSync(env.userData, { recursive: true, force: true });
});

describe('the settings writer', () => {
  it('takes each save into memory at once and a stream of them to disk once a second', async () => {
    const { getSettings, saveSettings } = await setup({ userId: 'me' });
    for (let px = 281; px <= 310; px++) {
      saveSettings({ chatPanelWidth: px });
      expect(getSettings().chatPanelWidth).toBe(px);
      vi.advanceTimersByTime(100);
    }

    // At 1 s, 2 s and 3 s: neither once per save nor held back until the stream stops.
    expect(env.writes).toBe(3);
    expect(onDisk()).toMatchObject({ userId: 'me', chatPanelWidth: 310 });
  });

  it('flushes what is pending at once, and only that', async () => {
    const { flushSettings, saveSettings } = await setup({ userId: 'me' });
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

  it("writes a first launch's minted userId", async () => {
    const { flushSettings, getSettings } = await setup();
    flushSettings();
    expect(onDisk().userId).toBe(getSettings().userId);
  });
});
