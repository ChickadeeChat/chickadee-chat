import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Receive saves on disk, end to end: real files in a temp folder, with Electron,
 * settings and the IPC registration faked, driven through the handlers the
 * renderer calls.
 */

const env = vi.hoisted(() => ({
  root: '',
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  quit: [] as (() => void)[],
  settings: { downloadDirectory: '', sharedFolderPath: '' },
  /** The Save dialog's pick, or null for a cancelled one. */
  savePick: null as string | null,
  /** The folder dialog's pick, or null for a cancelled one. */
  folderPick: null as string | null,
  revealed: [] as string[],
  /** Dialogs open right now, and the most ever open at once. */
  open: 0,
  maxOpen: 0,
}));

/** A dialog that stays open for a moment, so two shown together would overlap. */
async function shown<T>(result: T): Promise<T> {
  env.maxOpen = Math.max(env.maxOpen, ++env.open);
  await new Promise((resolve) => setTimeout(resolve, 5));
  env.open--;
  return result;
}

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) =>
      name === 'downloads'
        ? join(env.root, 'Downloads')
        : name === 'exe'
          ? join(env.root, 'Programs', 'Chickadee', 'Chickadee Chat.exe')
          : join(env.root, `os-${name}`),
    on: (event: string, listener: () => void) => {
      if (event === 'will-quit') env.quit.push(listener);
    },
  },
  dialog: {
    showSaveDialog: () => shown(env.savePick ? { canceled: false, filePath: env.savePick } : { canceled: true, filePath: '' }),
    showOpenDialog: () => shown(env.folderPick ? { canceled: false, filePaths: [env.folderPick] } : { canceled: true, filePaths: [] }),
  },
  shell: { showItemInFolder: (path: string) => env.revealed.push(path) },
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));

vi.mock('./settings', () => ({ getSettings: () => env.settings }));

const downloads = (): string => join(env.root, 'Downloads');
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const list = (dir: string): string[] => readdirSync(dir).sort();

/** A fresh main process over a temp folder holding an empty Downloads. */
async function setup(): Promise<typeof import('./fileTransfer')> {
  // The temp folder sits under LOCALAPPDATA, which a save folder may never be inside.
  vi.stubEnv('LOCALAPPDATA', '');
  env.root = mkdtempSync(join(tmpdir(), 'chickadee-ft-'));
  mkdirSync(downloads());
  env.handlers.clear();
  env.quit = [];
  env.settings = { downloadDirectory: '', sharedFolderPath: '' };
  env.savePick = null;
  env.folderPick = null;
  env.revealed = [];
  env.maxOpen = 0;

  vi.resetModules();
  const transfer = await import('./fileTransfer');
  const { setMainWindow } = await import('./mainWindow');
  setMainWindow({ isDestroyed: () => false } as never);
  transfer.configureFileTransfer();
  return transfer;
}

async function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = env.handlers.get(channel);
  if (!handler) throw new Error(`no handler for ${channel}`);
  return (await handler({}, ...args)) as T;
}

/** Streams `text` into the save open under `id` and finishes it; resolves with the final path. */
async function write(id: string, text: string): Promise<string> {
  await invoke('chickadee:write-file-chunk', id, bytes(text.slice(0, 3)));
  await invoke('chickadee:write-file-chunk', id, bytes(text.slice(3)));
  return invoke<string>('chickadee:end-file-save', id);
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const listener of env.quit) listener();
  rmSync(env.root, { recursive: true, force: true });
});

describe('a renderer that reloads', () => {
  it('ends every save the last one had open and forgets every folder it authorized', async () => {
    const transfer = await setup();
    env.folderPick = join(env.root, 'Picked');
    mkdirSync(env.folderPick);
    await invoke('chickadee:begin-auto-save', 't1', 'clip.mp4');
    await invoke('chickadee:write-file-chunk', 't1', bytes('par'));
    await invoke('chickadee:begin-batch-save', 'b1');

    await transfer.releaseFileSaves();

    expect(list(downloads())).toEqual([]);
    await expect(invoke('chickadee:write-file-chunk', 't1', bytes('tial'))).rejects.toThrow();
    expect(await invoke('chickadee:begin-batch-file-save', 'b1', 'f1', 'a.txt', '')).toBeNull();
    expect(await invoke('chickadee:begin-auto-save', 't1', 'clip.mp4')).toBe(join(downloads(), 'clip.mp4'));
  });
});

describe('a single save', () => {
  it('lands a trusted file in the download folder under its own name, with no .part left', async () => {
    await setup();

    const opened = await invoke<string>('chickadee:begin-auto-save', 't1', 'clip.mp4');
    const landed = await write('t1', 'file-bytes');

    expect(landed).toBe(join(downloads(), 'clip.mp4'));
    expect(opened).toBe(landed);
    expect(readFileSync(landed, 'utf8')).toBe('file-bytes');
    expect(list(downloads())).toEqual(['clip.mp4']);
  });

  it.runIf(process.platform === 'win32')('marks a received file as from the internet', async () => {
    await setup();
    await invoke('chickadee:begin-auto-save', 't1', 'setup.exe');

    const landed = await write('t1', 'file-bytes');

    expect(readFileSync(`${landed}:Zone.Identifier`, 'utf8')).toContain('ZoneId=3');
  });

  it('picks a free Explorer-style name past an existing file, a stray .part and an open save', async () => {
    await setup();
    writeFileSync(join(downloads(), 'clip.mp4'), 'old');
    writeFileSync(join(downloads(), 'clip (2).mp4.part'), 'torn');

    expect(await invoke('chickadee:begin-auto-save', 't1', 'clip.mp4')).toBe(join(downloads(), 'clip (3).mp4'));
    expect(await invoke('chickadee:begin-auto-save', 't2', 'clip.mp4')).toBe(join(downloads(), 'clip (4).mp4'));
  });

  it('saves into the chosen download folder, and falls back to Downloads once it is gone', async () => {
    await setup();
    const chosen = join(env.root, 'Received');
    mkdirSync(chosen);
    env.settings.downloadDirectory = chosen;

    expect(await invoke('chickadee:begin-auto-save', 't1', 'a.txt')).toBe(join(chosen, 'a.txt'));
    expect(await invoke('chickadee:download-directory')).toBe(chosen);
    rmSync(chosen, { recursive: true, force: true });
    expect(await invoke('chickadee:begin-auto-save', 't2', 'a.txt')).toBe(join(downloads(), 'a.txt'));
    expect(await invoke('chickadee:download-directory')).toBe(downloads());
  });

  it.each([
    ['app data', ['os-appData', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup']],
    ['the install folder', ['Programs', 'Chickadee']],
  ])('falls back to Downloads when the chosen folder is %s', async (_name, parts) => {
    await setup();
    const chosen = join(env.root, ...parts);
    mkdirSync(chosen, { recursive: true });
    env.settings.downloadDirectory = chosen;

    expect(await invoke('chickadee:begin-auto-save', 't1', 'a.txt')).toBe(join(downloads(), 'a.txt'));
    expect(await invoke('chickadee:download-directory')).toBe(downloads());
  });

  it('falls back to Downloads when the chosen folder reaches app data through a junction', async () => {
    await setup();
    mkdirSync(join(env.root, 'os-appData', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'), { recursive: true });
    symlinkSync(join(env.root, 'os-appData'), join(env.root, 'Application Data'), 'junction');
    env.settings.downloadDirectory = join(env.root, 'Application Data', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');

    expect(await invoke('chickadee:begin-auto-save', 't1', 'a.txt')).toBe(join(downloads(), 'a.txt'));
    expect(await invoke('chickadee:download-directory')).toBe(downloads());
  });

  it('Save As saves where the user picked, replacing a file they chose to overwrite', async () => {
    await setup();
    const picked = join(env.root, 'picked.txt');
    writeFileSync(picked, 'old');
    env.savePick = picked;

    expect(await invoke('chickadee:begin-file-save', 's1', 'a.txt')).toBe(picked);
    await write('s1', 'file-bytes');

    expect(readFileSync(picked, 'utf8')).toBe('file-bytes');
  });

  it('Save As gives nothing for a cancelled dialog, an id already saving, or a path another save holds', async () => {
    await setup();

    expect(await invoke('chickadee:begin-file-save', 's1', 'a.txt')).toBeNull();
    env.savePick = join(env.root, 'picked.txt');
    expect(await invoke('chickadee:begin-file-save', 's1', 'a.txt')).toBe(env.savePick);
    expect(await invoke('chickadee:begin-file-save', 's1', 'a.txt')).toBeNull();
    expect(await invoke('chickadee:begin-file-save', 's2', 'a.txt')).toBeNull();
  });

  it('shows a finished file in its folder, and nothing for an unknown id', async () => {
    await setup();
    await invoke('chickadee:begin-auto-save', 't1', 'a.txt');
    const landed = await write('t1', 'file-bytes');

    await invoke('chickadee:show-file-in-folder', 't1');
    await invoke('chickadee:show-file-in-folder', 'nope');

    expect(env.revealed).toEqual([landed]);
  });

  it('an aborted save leaves no .part and frees its id', async () => {
    await setup();
    await invoke('chickadee:begin-auto-save', 't1', 'a.txt');
    await invoke('chickadee:write-file-chunk', 't1', bytes('file'));

    await invoke('chickadee:abort-file-save', 't1');

    expect(list(downloads())).toEqual([]);
    expect(await invoke('chickadee:begin-auto-save', 't1', 'a.txt')).toBe(join(downloads(), 'a.txt'));
  });

  it('refuses a chunk for no open save, and a chunk that is not bytes', async () => {
    await setup();

    await expect(invoke('chickadee:write-file-chunk', 't1', bytes('file'))).rejects.toThrow();
    await expect(invoke('chickadee:end-file-save', 't1')).rejects.toThrow();
    await invoke('chickadee:begin-auto-save', 't1', 'a.txt');
    await expect(invoke('chickadee:write-file-chunk', 't1', 'file')).rejects.toThrow();
  });

  it('a disk error fails the chunk that meets it and every one after', async () => {
    await setup();
    const chosen = join(env.root, 'Received');
    mkdirSync(chosen);
    env.settings.downloadDirectory = chosen;
    await invoke('chickadee:begin-auto-save', 't1', 'a.txt');
    rmSync(chosen, { recursive: true });

    await expect(invoke('chickadee:write-file-chunk', 't1', bytes('file'))).rejects.toThrow();
    await expect(invoke('chickadee:write-file-chunk', 't1', bytes('file'))).rejects.toThrow();
  });

  it('quitting drops open saves and their .part files', async () => {
    await setup();
    await invoke('chickadee:begin-auto-save', 't1', 'a.txt');
    await invoke('chickadee:write-file-chunk', 't1', bytes('file'));

    for (const listener of env.quit) listener();

    await vi.waitFor(() => expect(list(downloads())).toEqual([]));
  });
});

describe('a batch', () => {
  it('lands each file in the picked folder, keeping a pulled folder whole under one free top name', async () => {
    await setup();
    const folder = join(env.root, 'Games');
    mkdirSync(join(folder, 'Mods'), { recursive: true });
    env.folderPick = folder;

    expect(await invoke('chickadee:begin-batch-save', 'b1')).toBe(folder);
    expect(await invoke('chickadee:begin-batch-file-save', 'b1', 'f1', 'a.txt', 'Mods/sub')).toBe('a.txt');
    expect(await invoke('chickadee:begin-batch-file-save', 'b1', 'f2', 'b.txt', 'Mods')).toBe('b.txt');
    const first = await write('f1', 'first');
    await write('f2', 'second');

    expect(first).toBe(join(folder, 'Mods (2)', 'sub', 'a.txt'));
    expect(readFileSync(join(folder, 'Mods (2)', 'b.txt'), 'utf8')).toBe('second');
    expect(list(join(folder, 'Mods'))).toEqual([]);
  });

  it("shows a batch as its first finished file's top folder", async () => {
    await setup();
    const folder = join(env.root, 'Games');
    mkdirSync(folder);
    env.folderPick = folder;
    await invoke('chickadee:begin-batch-save', 'b1');
    await invoke('chickadee:begin-batch-file-save', 'b1', 'f1', 'a.txt', 'Mods/sub');
    await invoke('chickadee:begin-batch-file-save', 'b1', 'f2', 'b.txt', '');
    await write('f1', 'first');
    await write('f2', 'second');

    await invoke('chickadee:show-file-in-folder', 'b1');

    expect(env.revealed).toEqual([join(folder, 'Mods')]);
  });

  // Only card ids reach show-in-folder, so a 10,000-file download must not leave 10,000 entries.
  it('remembers a batch by its own id, not by each file it saved', async () => {
    await setup();
    const folder = join(env.root, 'Games');
    mkdirSync(folder);
    env.folderPick = folder;
    await invoke('chickadee:begin-batch-save', 'b1');
    await invoke('chickadee:begin-batch-file-save', 'b1', 'f1', 'a.txt', '');
    await write('f1', 'first');

    await invoke('chickadee:show-file-in-folder', 'f1');
    await invoke('chickadee:show-file-in-folder', 'b1');

    expect(env.revealed).toEqual([join(folder, 'a.txt')]);
  });

  it('suffixes a file name taken in the batch folder', async () => {
    await setup();
    writeFileSync(join(downloads(), 'a.txt'), 'old');

    expect(await invoke('chickadee:authorize-auto-batch', 'b1')).toBe(downloads());
    expect(await invoke('chickadee:begin-batch-file-save', 'b1', 'f1', 'a.txt')).toBe('a (2).txt');
  });

  it('refuses a cancelled pick, a second pick for one batch, an unknown batch and a relDir outside the catalog', async () => {
    await setup();

    expect(await invoke('chickadee:begin-batch-save', 'b1')).toBeNull();
    env.folderPick = join(env.root, 'Games');
    mkdirSync(env.folderPick);
    expect(await invoke('chickadee:begin-batch-save', 'b1')).toBe(env.folderPick);
    expect(await invoke('chickadee:begin-batch-save', 'b1')).toBeNull();
    expect(await invoke('chickadee:authorize-auto-batch', 'b1')).toBeNull();
    expect(await invoke('chickadee:begin-batch-file-save', 'nope', 'f1', 'a.txt')).toBeNull();
    expect(await invoke('chickadee:begin-batch-file-save', 'b1', 'f1', 'a.txt', '../escape')).toBeNull();
  });

  it('a released batch authorizes no more files', async () => {
    await setup();
    await invoke('chickadee:authorize-auto-batch', 'b1');

    await invoke('chickadee:release-batch', 'b1');

    expect(await invoke('chickadee:begin-batch-file-save', 'b1', 'f1', 'a.txt')).toBeNull();
  });

  it('answers free space for a batch folder and an open save, and nothing else', async () => {
    await setup();
    await invoke('chickadee:authorize-auto-batch', 'b1');
    await invoke('chickadee:begin-auto-save', 't1', 'a.txt');

    expect(await invoke('chickadee:save-free-space', 'b1')).toBeGreaterThan(0);
    expect(await invoke('chickadee:save-free-space', 't1')).toBeGreaterThan(0);
    expect(await invoke('chickadee:save-free-space', 'nope')).toBeNull();
  });
});

describe('the download folder picker', () => {
  it('refuses a folder that overlaps the shared folder either way', async () => {
    await setup();
    const shared = join(env.root, 'Shared');
    mkdirSync(join(shared, 'inside'), { recursive: true });
    env.settings.sharedFolderPath = shared;

    env.folderPick = join(shared, 'inside');
    expect(await invoke('chickadee:choose-download-directory')).toEqual({ ok: false, reason: 'overlap-share' });
    env.folderPick = env.root;
    expect(await invoke('chickadee:choose-download-directory')).toEqual({ ok: false, reason: 'overlap-share' });
    env.folderPick = downloads();
    expect(await invoke('chickadee:choose-download-directory')).toEqual({ ok: true, path: downloads() });
    env.folderPick = null;
    expect(await invoke('chickadee:choose-download-directory')).toBeNull();
  });

  it('refuses app data and the install folder, and accepts any other folder', async () => {
    await setup();
    const startup = join(env.root, 'os-appData', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    const install = join(env.root, 'Programs', 'Chickadee');
    const plain = join(env.root, 'Received');
    for (const dir of [startup, install, plain]) mkdirSync(dir, { recursive: true });

    env.folderPick = startup;
    expect(await invoke('chickadee:choose-download-directory')).toEqual({ ok: false, reason: 'protected' });
    env.folderPick = install;
    expect(await invoke('chickadee:choose-download-directory')).toEqual({ ok: false, reason: 'protected' });
    env.folderPick = plain;
    expect(await invoke('chickadee:choose-download-directory')).toEqual({ ok: true, path: plain });
  });

  it('refuses a folder that reaches app data through a junction', async () => {
    await setup();
    mkdirSync(join(env.root, 'os-appData', 'Startup'), { recursive: true });
    symlinkSync(join(env.root, 'os-appData'), join(env.root, 'Application Data'), 'junction');

    env.folderPick = join(env.root, 'Application Data', 'Startup');
    expect(await invoke('chickadee:choose-download-directory')).toEqual({ ok: false, reason: 'protected' });
  });

  it('refuses a junction into the shared folder as overlapping it', async () => {
    await setup();
    const shared = join(env.root, 'Shared');
    mkdirSync(join(shared, 'inside'), { recursive: true });
    env.settings.sharedFolderPath = shared;
    symlinkSync(join(shared, 'inside'), join(env.root, 'Moved'), 'junction');

    env.folderPick = join(env.root, 'Moved');
    expect(await invoke('chickadee:choose-download-directory')).toEqual({ ok: false, reason: 'overlap-share' });
  });
});

describe('native dialogs', () => {
  it('open one after another, so an unprompted save never lands beside an open one', async () => {
    await setup();
    env.savePick = join(downloads(), 'a.txt');
    env.folderPick = downloads();

    await Promise.all([
      invoke('chickadee:begin-file-save', 's1', 'a.txt'),
      invoke('chickadee:begin-batch-save', 'b1'),
      invoke('chickadee:choose-download-directory'),
    ]);

    expect(env.maxOpen).toBe(1);
  });
});
