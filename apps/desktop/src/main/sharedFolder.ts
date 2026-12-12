import { randomUUID } from 'node:crypto';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { open, readdir, realpath, stat, type FileHandle } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { app, dialog } from 'electron';
import {
  MAX_ID_LEN,
  clampString,
  isSharedFolderFileSize,
  sanitizeSharedFolderPath,
  sanitizeSharedFolderRev,
  type PersistedSettings,
} from '@chickadee/shared';
import type { ShareRootRefusal, SharedFolderStatus } from '../ipc/channels';
import { autoSaveDir, machineFolders, realPathOf } from './fileTransfer';
import { handleInvoke } from './ipcHandle';
import { getMainWindow, oneDialogAtATime, pushToRenderer } from './mainWindow';
import { getSettings, onSettingChange } from './settings';
import {
  evaluateShareRoot,
  isSameOrInside,
  scanShare,
  serializeCatalog,
  type ScanIo,
  type ScanResult,
  type ShareRootContext,
} from './sharedFolderLogic';

/**
 * The shared folder's index and every read from it live here. The renderer
 * only ever names a catalog path, which is looked up in this index, and reads
 * through a handle opened after the containment and identity checks.
 *
 * The index is built when something asks for it, never at startup, and the
 * watcher only marks it dirty.
 */

const MAX_OPEN_HANDLES = 8;
const MAX_READ_BYTES = 1024 * 1024;
/** Consulted only while there is no watcher, e.g. after it failed on a network drive. */
const SCAN_TTL_MS = 60_000;
const SHARE_SETTING_KEYS: (keyof PersistedSettings)[] = [
  'sharedFolderEnabled',
  'sharedFolderPath',
  'sharedFolderIncludeHidden',
  'downloadDirectory',
];

interface ShareIndex {
  root: string;
  files: Map<string, { size: number; mtimeMs: number }>;
  scan: ScanResult;
  rev: string;
  catalog: Uint8Array;
  scannedAt: number;
}

let index: ShareIndex | null = null;
let dirty = true;
let generation = 0;
let scanning: { gen: number; done: Promise<ShareIndex | null> } | null = null;
let scanError: SharedFolderStatus['error'];
let watcher: FSWatcher | null = null;
let watchedRoot = '';
let knownDirs = new Set<string>();
const handles = new Map<string, FileHandle>();

const SCAN_IO: ScanIo = {
  readdir: async (dir) =>
    (await readdir(dir, { withFileTypes: true })).map((d) => ({
      name: d.name,
      isFile: d.isFile(),
      isDirectory: d.isDirectory(),
    })),
  stat: (file) => stat(file),
  join,
};

function pathOr(name: Parameters<typeof app.getPath>[0]): string {
  try {
    return app.getPath(name);
  } catch {
    return '';
  }
}

function shareContext(): ShareRootContext {
  const env = process.env;
  const { appData, userData, systemRoots } = machineFolders();
  return {
    home: pathOr('home'),
    appData,
    userData,
    systemRoots,
    broadFolders: [
      ...(['documents', 'desktop', 'downloads', 'pictures', 'videos', 'music'] as const).map(pathOr),
      env.OneDrive ?? '',
      env.OneDriveConsumer ?? '',
      env.OneDriveCommercial ?? '',
    ],
    downloadDir: realPathOf(autoSaveDir()),
  };
}

/** Judges both the path as written and where it really leads, since a junction can point anywhere. */
async function checkRoot(
  path: string,
): Promise<{ root: string; warning?: 'broad' } | { error: ShareRootRefusal | 'missing' }> {
  const ctx = shareContext();
  const written = evaluateShareRoot(path, ctx);
  if (!written.ok) return { error: written.reason };
  let root: string;
  try {
    root = await realpath(path);
    if (!(await stat(root)).isDirectory()) return { error: 'missing' };
  } catch {
    return { error: 'missing' };
  }
  // the folders resolved too: realpath expands an 8.3 short name the context may still hold
  const real = evaluateShareRoot(root, {
    ...ctx,
    home: realPathOf(ctx.home),
    appData: ctx.appData.map(realPathOf),
    userData: realPathOf(ctx.userData),
    systemRoots: ctx.systemRoots.map(realPathOf),
  });
  if (!real.ok) return { error: real.reason };
  return { root, warning: written.warning };
}

function stopWatching(): void {
  watcher?.close();
  watcher = null;
  watchedRoot = '';
  dirty = true;
}

function watchRoot(root: string): void {
  if (watcher && watchedRoot === root) return;
  stopWatching();
  try {
    watcher = watch(root, { recursive: true }, (type, name) => {
      // Listing a folder bumps its last-access time, which arrives as a change to
      // that folder (measured), so honoring it would make every scan dirty its
      // own index. A real addition, removal or rename inside arrives as a rename.
      if (type === 'change' && name && knownDirs.has(name.split(sep).join('/'))) return;
      dirty = true;
    });
    watcher.on('error', stopWatching);
    watchedRoot = root;
  } catch {
    watcher = null;
  }
}

async function buildIndex(path: string, includeHidden: boolean, gen: number): Promise<ShareIndex | null> {
  const checked = await checkRoot(path);
  // The share changed during the check: the watcher and knownDirs now belong to the new one.
  if (gen !== generation) return null;
  if ('error' in checked) {
    scanError = checked.error;
    index = null;
    return null;
  }
  // Watching and clearing both come before the walk, so a change made during it
  // dirties the result again, and the walk's own noise is already filtered.
  knownDirs = new Set();
  watchRoot(checked.root);
  dirty = false;
  try {
    const scan = await scanShare(checked.root, includeHidden, SCAN_IO, knownDirs);
    if (gen !== generation) return null;
    const { rev, bytes } = serializeCatalog(scan);
    index = {
      root: checked.root,
      files: new Map(scan.entries.map((e) => [e.path, e])),
      scan,
      rev,
      catalog: bytes,
      scannedAt: Date.now(),
    };
    scanError = undefined;
    return index;
  } catch {
    scanError = 'unreadable';
    index = null;
    return null;
  }
}

async function ensureIndex(): Promise<ShareIndex | null> {
  for (;;) {
    const gen = generation;
    const { sharedFolderEnabled, sharedFolderPath, sharedFolderIncludeHidden } = getSettings();
    if (!sharedFolderEnabled || !sharedFolderPath) return null;
    if (index && !dirty && (watcher || Date.now() - index.scannedAt < SCAN_TTL_MS)) return index;
    // A scan of the share as it was answers nobody now: wait it out, then scan this one.
    if (scanning && scanning.gen !== gen) {
      await scanning.done;
      continue;
    }
    scanning ??= {
      gen,
      done: buildIndex(sharedFolderPath, sharedFolderIncludeHidden, gen).finally(() => {
        scanning = null;
      }),
    };
    const built = await scanning.done;
    if (gen === generation) return built;
  }
}

async function status(scan: boolean): Promise<SharedFolderStatus> {
  const { sharedFolderEnabled, sharedFolderPath } = getSettings();
  if (!sharedFolderEnabled) return { state: 'off', path: sharedFolderPath };
  if (!sharedFolderPath) return { state: 'no-folder', path: '' };
  const checked = await checkRoot(sharedFolderPath);
  if ('error' in checked) return { state: 'error', path: sharedFolderPath, error: checked.error };
  const idx = scan ? await ensureIndex() : index;
  if (scan && !idx) return { state: 'error', path: sharedFolderPath, error: scanError ?? 'unreadable' };
  return {
    state: 'ready',
    path: sharedFolderPath,
    ...(checked.warning ? { warning: checked.warning } : {}),
    ...(idx
      ? {
          scan: {
            files: idx.scan.entries.length,
            bytes: idx.scan.bytes,
            truncated: idx.scan.truncated,
            skipped: idx.scan.skipped,
            scannedAt: idx.scannedAt,
          },
        }
      : {}),
  };
}

export function closeSharedFolderHandles(): void {
  for (const handle of handles.values()) void handle.close().catch(() => undefined);
  handles.clear();
}

/**
 * save-settings calls this for any setting the share depends on. Open handles
 * survive only if the share still resolves to the same folder: a disabled or
 * moved share must stop serving, not just stop listing.
 */
export function onSharedFolderSettingsChanged(): void {
  generation += 1;
  const previousRoot = index?.root ?? watchedRoot;
  index = null;
  stopWatching();
  void (async () => {
    const { sharedFolderEnabled, sharedFolderPath } = getSettings();
    const checked = sharedFolderEnabled && sharedFolderPath ? await checkRoot(sharedFolderPath) : null;
    if (!checked || 'error' in checked || checked.root !== previousRoot) closeSharedFolderHandles();
    pushToRenderer('chickadee:shared-folder-changed');
  })();
}

export function configureSharedFolder(): void {
  onSettingChange(SHARE_SETTING_KEYS, onSharedFolderSettingsChanged);
  handleInvoke('chickadee:shared-folder-choose', async () => {
    const win = getMainWindow();
    if (!win) return null;
    const current = getSettings().sharedFolderPath;
    const { canceled, filePaths } = await oneDialogAtATime(() => dialog.showOpenDialog(win, {
      title: 'Choose a folder to share',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: current && existsSync(current) ? current : pathOr('documents'),
    }));
    const picked = canceled ? undefined : filePaths[0];
    if (!picked) return null;
    const checked = await checkRoot(picked);
    if ('error' in checked) return checked.error === 'missing' ? null : { ok: false, reason: checked.error };
    try {
      const scan = await scanShare(checked.root, getSettings().sharedFolderIncludeHidden, SCAN_IO);
      return {
        ok: true,
        path: picked,
        ...(checked.warning ? { warning: checked.warning } : {}),
        catalog: serializeCatalog(scan).bytes,
      };
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
  });

  handleInvoke('chickadee:shared-folder-status', (_e, scan: unknown) => status(scan === true));

  handleInvoke('chickadee:shared-folder-catalog', async (_e, ifRev: unknown) => {
    const idx = await ensureIndex();
    if (!idx) return null;
    return sanitizeSharedFolderRev(ifRev) === idx.rev
      ? { rev: idx.rev, unchanged: true as const }
      : { rev: idx.rev, bytes: idx.catalog };
  });

  handleInvoke('chickadee:shared-folder-open', async (_e, pathArg: unknown, sizeArg: unknown) => {
    const rel = sanitizeSharedFolderPath(pathArg);
    if (!rel || !isSharedFolderFileSize(sizeArg) || handles.size >= MAX_OPEN_HANDLES) return null;
    // Never waits on a rescan, which a busy folder would otherwise pay per file:
    // the fstat below already refuses a file that changed since it was listed.
    const idx = index ?? (await ensureIndex());
    const entry = idx?.files.get(rel);
    if (!idx || !entry || entry.size !== sizeArg) return null;
    const gen = generation;
    let handle: FileHandle | undefined;
    try {
      const real = await realpath(join(idx.root, ...rel.split('/')));
      if (real === idx.root || !isSameOrInside(real, idx.root)) return null;
      handle = await open(real, 'r');
      const st = await handle.stat();
      if (gen !== generation || !st.isFile() || st.size !== entry.size || st.mtimeMs !== entry.mtimeMs) {
        await handle.close();
        return null;
      }
      const id = randomUUID();
      handles.set(id, handle);
      return id;
    } catch {
      await handle?.close().catch(() => undefined);
      return null;
    }
  });

  handleInvoke('chickadee:shared-folder-read', async (_e, id: unknown, offset: unknown, length: unknown) => {
    const handle = handles.get(clampString(id, MAX_ID_LEN));
    if (
      !handle ||
      typeof offset !== 'number' ||
      typeof length !== 'number' ||
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      offset < 0 ||
      length <= 0
    ) {
      throw new Error('invalid read');
    }
    const buf = new Uint8Array(Math.min(length, MAX_READ_BYTES));
    const { bytesRead } = await handle.read(buf, 0, buf.length, offset);
    // A view would clone its whole buffer across IPC; a short read sends only what was read.
    return bytesRead === buf.length ? buf : buf.slice(0, bytesRead);
  });

  handleInvoke('chickadee:shared-folder-close', async (_e, id: unknown) => {
    const key = clampString(id, MAX_ID_LEN);
    const handle = handles.get(key);
    handles.delete(key);
    await handle?.close().catch(() => undefined);
  });

  app.on('will-quit', () => {
    watcher?.close();
    closeSharedFolderHandles();
  });
}
