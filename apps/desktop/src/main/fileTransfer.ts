import { dirname, join } from 'node:path';
import { rename, statfs, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { app, dialog, shell } from 'electron';
import { handleInvoke } from './ipcHandle';
import { getMainWindow, oneDialogAtATime } from './mainWindow';
import { MAX_ID_LEN, clampString, sanitizeSaveFileName } from '@chickadee/shared';
import type { DownloadFolderChoice } from '../ipc/channels';
import { availableFileName, resolveRelDir } from './fileTransferLogic';
import { createPartSink } from './partSink';
import { getSettings } from './settings';
import { isSameOrInside } from './sharedFolderLogic';

/**
 * The sandboxed renderer moves DataChannel chunks over IPC; the native
 * dialogs and every filesystem path live here, and the bytes go through a
 * `.part` sink keyed by transferId.
 *
 * Three destinations: the Save As dialog, one folder pick per batch
 * (`batchDirs` authorizes the derived per-file streams), and dialog-less
 * download-folder saves (Downloads unless `downloadDirectory` is set) for
 * auto-accepted transfers.
 */

// Node's rename replaces an existing target on Windows, which covers the user
// having picked an existing file to overwrite in the Save dialog.
const saves = createPartSink(async (_id, partPath, finalPath) => {
  await rename(partPath, finalPath);
  await markOfTheWeb(finalPath);
});
/** A card's id (a single save's transferId, or a batchId) -> what show-in-folder reveals; the renderer never handles paths. */
const completed = new Map<string, string>();
/** batchId -> the directory the receiver authorized for that batch's files. */
const batchDirs = new Map<string, string>();
/** per-file transferId -> its batch, and what the batch card reveals when not the file itself: a pulled folder's top. */
const fileBatch = new Map<string, { batchId: string; reveal?: string }>();
/** batchId -> a pulled folder's requested name -> the free name it was given in the batch folder. */
const topDirs = new Map<string, Map<string, string>>();

/** A target is taken if the file, its .part, or an active save already claims it. */
function isTargetTaken(finalPath: string): boolean {
  return existsSync(finalPath) || existsSync(`${finalPath}.part`) || saves.holds(finalPath);
}

/** Explorer-style free name inside `dir`; the loop itself is fileTransferLogic's. */
function availableFileNameIn(dir: string, suggestedName: string): string {
  return availableFileName(suggestedName, (candidate) => isTargetTaken(join(dir, candidate)));
}

/**
 * Mark-of-the-Web, as a browser download gets: SmartScreen then vets an
 * executable before it runs and Office opens documents in Protected View.
 * FAT, exFAT and some network drives have no alternate streams.
 */
export async function markOfTheWeb(path: string): Promise<void> {
  if (process.platform !== 'win32') return;
  await writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => undefined);
}

/** Folders that belong to Windows or to apps, this app's install folder included. */
export function machineFolders(): { appData: string[]; userData: string; systemRoots: string[]; install: string } {
  const env = process.env;
  return {
    appData: [app.getPath('appData'), env.LOCALAPPDATA ?? ''],
    userData: app.getPath('userData'),
    systemRoots: [env.SystemRoot, env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData].map((dir) => dir ?? ''),
    install: dirname(app.getPath('exe')),
  };
}

/** Native, to match the `realpath` the share root check uses; a path that does not resolve stands for itself. */
export function realPathOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * One direction only: a folder that merely contains one of them (the home folder) stays allowed.
 * Judged where it really leads too, because every Windows profile keeps junctions such as
 * `Application Data` into app data.
 */
function isProtected(dir: string): boolean {
  const { appData, userData, systemRoots, install } = machineFolders();
  const real = realPathOf(dir);
  // both sides resolved: realpath expands an 8.3 short name the folder list may still hold
  return [...appData, userData, ...systemRoots, install].some((folder) => isSameOrInside(dir, folder) || isSameOrInside(real, realPathOf(folder)));
}

/**
 * Where dialog-less saves land and where the dialogs start. The existsSync
 * fallback is load-bearing, not defensive: the chosen folder can be an
 * unplugged drive or a deleted directory, and the alternative is a silently
 * failed auto-accept for a transfer the sender believes is running. A
 * protected folder falls back too: the setting is renderer-written, and a
 * dialog-less save into the install folder or the Startup folder is one step
 * from DLL sideloading or logon persistence.
 */
export function autoSaveDir(): string {
  const dir = getSettings().downloadDirectory;
  return dir && existsSync(dir) && !isProtected(dir) ? dir : app.getPath('downloads');
}

/** For a renderer that reloaded: its saves have nobody left to end them, and its cards and authorizations are gone. */
export function releaseFileSaves(): Promise<void> {
  batchDirs.clear();
  fileBatch.clear();
  topDirs.clear();
  completed.clear();
  return saves.abortAll();
}

export function configureFileTransfer(): void {
  handleInvoke('chickadee:download-directory', () => autoSaveDir());

  handleInvoke('chickadee:choose-download-directory', async (): Promise<DownloadFolderChoice | null> => {
    const win = getMainWindow();
    if (!win) return null;
    const { canceled, filePaths } = await oneDialogAtATime(() => dialog.showOpenDialog(win, {
      title: 'Save received files to',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: autoSaveDir(),
    }));
    const dir = canceled ? undefined : filePaths[0];
    if (!dir) return null;
    if (isProtected(dir)) return { ok: false, reason: 'protected' };
    // Received files landing inside the shared folder would be published the moment they arrive.
    const shared = getSettings().sharedFolderPath;
    const [realDir, realShared] = [realPathOf(dir), realPathOf(shared)];
    if (shared && (isSameOrInside(realDir, realShared) || isSameOrInside(realShared, realDir))) return { ok: false, reason: 'overlap-share' };
    return { ok: true, path: dir };
  });

  handleInvoke(
    'chickadee:begin-file-save',
    async (_e, transferId: unknown, suggestedName: unknown): Promise<string | null> => {
      const id = clampString(transferId, MAX_ID_LEN);
      const win = getMainWindow();
      if (!id || saves.pathOf(id) || !win) return null;
      const { canceled, filePath } = await oneDialogAtATime(() => dialog.showSaveDialog(win, {
        defaultPath: join(autoSaveDir(), sanitizeSaveFileName(suggestedName)),
      }));
      if (canceled || !filePath) return null;
      // The dialog is async: open refuses the id or a path another save took meanwhile.
      return saves.open(id, filePath) ? filePath : null;
    },
  );

  // One folder pick authorizes a whole batch; per-file streams open lazily via
  // begin-batch-file-save as each file's transfer starts.
  handleInvoke('chickadee:begin-batch-save', async (_e, batchId: unknown): Promise<string | null> => {
    const id = clampString(batchId, MAX_ID_LEN);
    const win = getMainWindow();
    if (!id || batchDirs.has(id) || !win) return null;
    const { canceled, filePaths } = await oneDialogAtATime(() => dialog.showOpenDialog(win, {
      title: 'Save files to folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: autoSaveDir(),
    }));
    const dir = canceled ? undefined : filePaths[0];
    if (!dir || batchDirs.has(id)) return null;
    batchDirs.set(id, dir);
    return dir;
  });

  // Trusted senders: authorize the download folder as the batch dir with no dialog.
  handleInvoke('chickadee:authorize-auto-batch', (_e, batchId: unknown): string | null => {
    const id = clampString(batchId, MAX_ID_LEN);
    if (!id || batchDirs.has(id)) return null;
    const dir = autoSaveDir();
    batchDirs.set(id, dir);
    return dir;
  });

  // Trusted senders, single file: dialog-less save into the download folder.
  handleInvoke('chickadee:begin-auto-save', (_e, transferId: unknown, suggestedName: unknown): string | null => {
    const id = clampString(transferId, MAX_ID_LEN);
    if (!id) return null;
    const dir = autoSaveDir();
    const finalPath = join(dir, availableFileNameIn(dir, clampString(suggestedName, 255) || 'download'));
    return saves.open(id, finalPath) ? finalPath : null;
  });

  // Open one batch file's stream inside its authorized dir (collision-suffixed),
  // under the folders a shared-folder download carries along.
  handleInvoke(
    'chickadee:begin-batch-file-save',
    (_e, batchId: unknown, fileTransferId: unknown, suggestedName: unknown, relDir: unknown): string | null => {
      const batch = clampString(batchId, MAX_ID_LEN);
      const id = clampString(fileTransferId, MAX_ID_LEN);
      const batchDir = batchDirs.get(batch);
      if (!batchDir || !id || saves.pathOf(id)) return null;
      let dir = batchDir;
      let reveal: string | undefined;
      if (typeof relDir === 'string' && relDir) {
        const tops = topDirs.get(batch) ?? new Map<string, string>();
        topDirs.set(batch, tops);
        const segments = resolveRelDir(relDir, tops, (name) => existsSync(join(batchDir, name)));
        if (!segments) return null;
        dir = join(batchDir, ...segments);
        reveal = join(batchDir, segments[0]);
        try {
          // Synchronous, so a second download can't claim the same free name in between.
          mkdirSync(dir, { recursive: true });
        } catch {
          return null;
        }
      }
      const fileName = availableFileNameIn(dir, clampString(suggestedName, 255) || 'download');
      saves.open(id, join(dir, fileName));
      fileBatch.set(id, { batchId: batch, reveal });
      return fileName;
    },
  );

  // Free bytes where a batch, or an opened single save, will land.
  handleInvoke('chickadee:save-free-space', async (_e, rawId: unknown): Promise<number | null> => {
    const id = clampString(rawId, MAX_ID_LEN);
    const save = saves.pathOf(id);
    const dir = batchDirs.get(id) ?? (save && dirname(save));
    if (!dir) return null;
    try {
      const fs = await statfs(dir);
      return fs.bavail * fs.bsize;
    } catch {
      return null;
    }
  });

  // Batch settled (done/cancelled/error): drop its authorization + id links.
  handleInvoke('chickadee:release-batch', (_e, batchId: unknown): void => {
    const id = clampString(batchId, MAX_ID_LEN);
    batchDirs.delete(id);
    topDirs.delete(id);
    for (const [fileId, file] of fileBatch) {
      if (file.batchId === id) fileBatch.delete(fileId);
    }
  });

  handleInvoke('chickadee:write-file-chunk', (_e, transferId: unknown, chunk: unknown) =>
    saves.write(clampString(transferId, MAX_ID_LEN), chunk),
  );

  handleInvoke('chickadee:end-file-save', async (_e, transferId: unknown): Promise<string> => {
    const id = clampString(transferId, MAX_ID_LEN);
    const finalPath = await saves.end(id);
    // A batch's files are no card of their own: its first finished file answers
    // show-in-folder(batchId), revealing the receive folder.
    const file = fileBatch.get(id);
    if (!file) completed.set(id, finalPath);
    else {
      fileBatch.delete(id);
      if (!completed.has(file.batchId)) completed.set(file.batchId, file.reveal ?? finalPath);
    }
    return finalPath;
  });

  handleInvoke('chickadee:abort-file-save', (_e, transferId: unknown) => saves.abort(clampString(transferId, MAX_ID_LEN)));

  handleInvoke('chickadee:show-file-in-folder', (_e, transferId: unknown): void => {
    const path = completed.get(clampString(transferId, MAX_ID_LEN));
    if (path) shell.showItemInFolder(path);
  });

  app.on('will-quit', () => {
    saves.destroy();
    batchDirs.clear();
    fileBatch.clear();
    topDirs.clear();
  });
}
