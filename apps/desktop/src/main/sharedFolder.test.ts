import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The share's index in main, over real temp folders, driven through the handlers the renderer calls. */

const env = vi.hoisted(() => ({
  root: '',
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  settings: { sharedFolderEnabled: true, sharedFolderPath: '', sharedFolderIncludeHidden: false },
  /** Roots watched and not yet closed. */
  watching: new Set<string>(),
}));

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  watch: (root: string) => {
    env.watching.add(root);
    return { close: () => env.watching.delete(root), on: () => {} };
  },
}));

vi.mock('electron', () => ({
  app: { getPath: (name: string) => join(env.root, `os-${name}`), on: () => {} },
  dialog: {},
}));
vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => env.handlers.set(channel, handler),
}));
vi.mock('./settings', () => ({ getSettings: () => env.settings, onSettingChange: () => () => {} }));
vi.mock('./mainWindow', () => ({ getMainWindow: () => null, pushToRenderer: () => {} }));
vi.mock('./fileTransfer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./fileTransfer')>()),
  autoSaveDir: () => join(env.root, 'Downloads'),
}));

let shared: typeof import('./sharedFolder');

beforeEach(async () => {
  // The temp folder sits under LOCALAPPDATA, which a share may never be inside.
  vi.stubEnv('LOCALAPPDATA', '');
  env.root = mkdtempSync(join(tmpdir(), 'chickadee-share-'));
  env.handlers.clear();
  env.watching.clear();
  env.settings.sharedFolderEnabled = true;
  vi.resetModules();
  shared = await import('./sharedFolder');
  shared.configureSharedFolder();
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(env.root, { recursive: true, force: true });
});

function folder(name: string, file: string): string {
  const dir = join(env.root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, file), 'x');
  return dir;
}

const catalog = () =>
  env.handlers.get('chickadee:shared-folder-catalog')!(null, undefined) as Promise<{ rev: string; bytes: Uint8Array } | null>;

describe('shared folder index', () => {
  it("serves the chosen folder's catalog", async () => {
    env.settings.sharedFolderPath = folder('A', 'from-a.txt');
    expect(new TextDecoder().decode((await catalog())!.bytes)).toContain('from-a.txt');
  });

  it('answers a request made after a share change from the new folder, never the scan it replaced', async () => {
    env.settings.sharedFolderPath = folder('A', 'from-a.txt');
    const first = catalog();
    env.settings.sharedFolderPath = folder('B', 'from-b.txt');
    shared.onSharedFolderSettingsChanged();
    const second = await catalog();
    expect(second).not.toBeNull();
    expect(new TextDecoder().decode(second!.bytes)).toContain('from-b.txt');
    expect(new TextDecoder().decode((await first)!.bytes)).toContain('from-b.txt');
  });

  it('leaves a folder unwatched once it stops being shared mid-scan', async () => {
    env.settings.sharedFolderPath = folder('A', 'from-a.txt');
    const first = catalog();
    env.settings.sharedFolderEnabled = false;
    shared.onSharedFolderSettingsChanged();
    expect(await first).toBeNull();
    expect([...env.watching]).toEqual([]);
  });

  it('refuses a share root that holds the download folder through a junction', async () => {
    const root = folder('Share', 'a.txt');
    mkdirSync(join(root, 'dl'));
    symlinkSync(join(root, 'dl'), join(env.root, 'Downloads'), 'junction');
    env.settings.sharedFolderPath = root;
    expect(await catalog()).toBeNull();
  });

  it('refuses a share root that reaches app data through a junction', async () => {
    mkdirSync(join(env.root, 'os-appData'));
    folder(join('os-appData', 'Share'), 'a.txt');
    symlinkSync(join(env.root, 'os-appData'), join(env.root, 'Application Data'), 'junction');
    env.settings.sharedFolderPath = join(env.root, 'Application Data', 'Share');
    expect(await catalog()).toBeNull();
  });

  it('opens no file for a request still in flight when sharing is switched off', async () => {
    env.settings.sharedFolderPath = folder('A', 'from-a.txt');
    await catalog();
    const opening = env.handlers.get('chickadee:shared-folder-open')!(null, 'from-a.txt', 1) as Promise<string | null>;
    env.settings.sharedFolderEnabled = false;
    shared.onSharedFolderSettingsChanged();
    const handle = await opening;
    try {
      expect(handle).toBeNull();
    } finally {
      await env.handlers.get('chickadee:shared-folder-close')!(null, handle);
    }
  });
});
