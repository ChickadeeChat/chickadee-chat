import { dirname, join } from 'node:path';
import { rename, statfs, unlink, writeFile } from 'node:fs/promises';
import { createWriteStream, existsSync, mkdirSync, unlinkSync, type WriteStream } from 'node:fs';
import { app, dialog, shell } from 'electron';
import { handleInvoke } from './ipcHandle';
import type { BrowserWindow } from 'electron';
import { MAX_ID_LEN, clampString, sanitizeSaveFileName } from '@chickadee/shared';
import type { DownloadFolderChoice } from '../ipc/channels';
import { availableFileName, resolveRelDir } from './fileTransferLogic';
import { getSettings } from './settings';
import { isSameOrInside } from './sharedFolderLogic';

/**
 * The sandboxed renderer moves DataChannel chunks over IPC; the write streams,
 * the native dialogs and every filesystem path live here. Data lands in
 * `<path>.part` and is renamed only on a byte-complete finish, so a torn
 * transfer can never masquerade as the finished file.
 *
 * Three destinations: the Save As dialog, one folder pick per batch
 * (`batchDirs` authorizes the derived per-file streams), and dialog-less
 * download-folder saves (Downloads unless `downloadDirectory` is set) for
 * auto-accepted transfers.
 */

interface ActiveSave {
  stream: WriteStream;
  partPath: string;
  finalPath: string;
  /** First stream error (e.g. disk full); later writes fail fast on it. */
  failed: Error | null;
  /** What the batch card reveals when not the file itself: a pulled folder's top. */
  reveal?: string;
}

/** transferId -> open .part write stream. */
const saves = new Map<string, ActiveSave>();
/** transferId -> final path of a completed save (for show-in-folder; the renderer never handles paths). */
const completed = new Map<string, string>();
/** batchId -> the directory the receiver authorized for that batch's files. */
const batchDirs = new Map<string, string>();
/** per-file transferId -> its batchId (back-fills `completed` for the batch card's reveal). */
const fileBatch = new Map<string, string>();
/** batchId -> a pulled folder's requested name -> the free name it was given in the batch folder. */
const topDirs = new Map<string, Map<string, string>>();
let mainWindow: BrowserWindow | null = null;

export function setFileTransferMainWindow(w: BrowserWindow | null): void {
  mainWindow = w;
}

/** A target is taken if the file, its .part, or an active save already claims it. */
function isTargetTaken(finalPath: string): boolean {
  if (existsSync(finalPath) || existsSync(`${finalPath}.part`)) return true;
  for (const save of saves.values()) {
    if (save.finalPath === finalPath) return true;
  }
  return false;
}

/** Explorer-style free name inside `dir`; the loop itself is fileTransferLogic's. */
function availableFileNameIn(dir: string, suggestedName: string): string {
  return availableFileName(suggestedName, (candidate) => isTargetTaken(join(dir, candidate)));
}

function openSave(transferId: string, finalPath: string, reveal?: string): void {
  const partPath = `${finalPath}.part`;
  const entry: ActiveSave = {
    stream: createWriteStream(partPath),
    partPath,
    finalPath,
    failed: null,
    reveal,
  };
  entry.stream.on('error', (err) => {
    entry.failed = err;
  });
  saves.set(transferId, entry);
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

/**
 * Where dialog-less saves land and where the dialogs start. The existsSync
 * fallback is load-bearing, not defensive: the chosen folder can be an
 * unplugged drive or a deleted directory, and the alternative is a silently
 * failed auto-accept for a transfer the sender believes is running.
 */
export function autoSaveDir(): string {
  const dir = getSettings().downloadDirectory;
  return dir && existsSync(dir) ? dir : app.getPath('downloads');
}

export function configureFileTransfer(): void {
  handleInvoke('chickadee:choose-download-directory', async (): Promise<DownloadFolderChoice | null> => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Save received files to',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: autoSaveDir(),
    });
    const dir = canceled ? undefined : filePaths[0];
    if (!dir) return null;
    // Received files landing inside the shared folder would be published the moment they arrive.
    const shared = getSettings().sharedFolderPath;
    if (shared && (isSameOrInside(dir, shared) || isSameOrInside(shared, dir))) return { ok: false, reason: 'overlap-share' };
    return { ok: true, path: dir };
  });

  handleInvoke(
    'chickadee:begin-file-save',
    async (_e, transferId: unknown, suggestedName: unknown): Promise<string | null> => {
      const id = clampString(transferId, MAX_ID_LEN);
      if (!id || saves.has(id) || !mainWindow || mainWindow.isDestroyed()) return null;
      const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
        defaultPath: join(autoSaveDir(), sanitizeSaveFileName(suggestedName)),
      });
      if (canceled || !filePath) return null;
      // The dialog is async: re-check the id and reject a path another active
      // save is already writing to (two .part streams on one target).
      if (saves.has(id)) return null;
      for (const other of saves.values()) {
        if (other.finalPath === filePath) return null;
      }
      openSave(id, filePath);
      return filePath;
    },
  );

  // One folder pick authorizes a whole batch; per-file streams open lazily via
  // begin-batch-file-save as each file's transfer starts.
  handleInvoke('chickadee:begin-batch-save', async (_e, batchId: unknown): Promise<string | null> => {
    const id = clampString(batchId, MAX_ID_LEN);
    if (!id || batchDirs.has(id) || !mainWindow || mainWindow.isDestroyed()) return null;
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Save files to folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: autoSaveDir(),
    });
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
    if (!id || saves.has(id)) return null;
    const dir = autoSaveDir();
    const finalPath = join(dir, availableFileNameIn(dir, clampString(suggestedName, 255) || 'download'));
    openSave(id, finalPath);
    return finalPath;
  });

  // Open one batch file's stream inside its authorized dir (collision-suffixed),
  // under the folders a shared-folder download carries along.
  handleInvoke(
    'chickadee:begin-batch-file-save',
    (_e, batchId: unknown, fileTransferId: unknown, suggestedName: unknown, relDir: unknown): string | null => {
      const batch = clampString(batchId, MAX_ID_LEN);
      const id = clampString(fileTransferId, MAX_ID_LEN);
      const batchDir = batchDirs.get(batch);
      if (!batchDir || !id || saves.has(id)) return null;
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
      openSave(id, join(dir, fileName), reveal);
      fileBatch.set(id, batch);
      return fileName;
    },
  );

  // Free bytes where a batch, or an opened single save, will land.
  handleInvoke('chickadee:save-free-space', async (_e, rawId: unknown): Promise<number | null> => {
    const id = clampString(rawId, MAX_ID_LEN);
    const save = saves.get(id);
    const dir = batchDirs.get(id) ?? (save && dirname(save.finalPath));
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
    for (const [fileId, batch] of fileBatch) {
      if (batch === id) fileBatch.delete(fileId);
    }
  });

  handleInvoke('chickadee:write-file-chunk', async (_e, transferId: unknown, chunk: unknown): Promise<void> => {
    const save = saves.get(clampString(transferId, MAX_ID_LEN));
    if (!save) throw new Error('unknown transfer');
    if (save.failed) throw save.failed;
    if (!(chunk instanceof Uint8Array)) throw new Error('invalid chunk');
    // The invoke promise resolving per-chunk IS the renderer's backpressure,
    // and a disk error (e.g. disk full) rejects the exact failing chunk.
    await new Promise<void>((resolve, reject) => {
      save.stream.write(chunk, (err) => (err ? reject(err) : resolve()));
    });
  });

  handleInvoke('chickadee:end-file-save', async (_e, transferId: unknown): Promise<string> => {
    const id = clampString(transferId, MAX_ID_LEN);
    const save = saves.get(id);
    if (!save) throw new Error('unknown transfer');
    if (save.failed) throw save.failed;
    await new Promise<void>((resolve, reject) => {
      save.stream.once('error', reject);
      save.stream.end(() => resolve());
    });
    // Node's rename replaces an existing target on Windows — covers the user
    // having picked an existing file to overwrite in the Save dialog.
    await rename(save.partPath, save.finalPath);
    await markOfTheWeb(save.finalPath);
    saves.delete(id);
    completed.set(id, save.finalPath);
    // First finished file of a batch also answers show-in-folder(batchId),
    // so the batch card's "Show in folder" reveals the receive folder.
    const batchId = fileBatch.get(id);
    if (batchId) {
      fileBatch.delete(id);
      if (!completed.has(batchId)) completed.set(batchId, save.reveal ?? save.finalPath);
    }
    return save.finalPath;
  });

  handleInvoke('chickadee:abort-file-save', async (_e, transferId: unknown): Promise<void> => {
    const id = clampString(transferId, MAX_ID_LEN);
    const save = saves.get(id);
    if (!save) return;
    saves.delete(id);
    // Wait for the fd to actually close before unlinking (Windows holds it).
    await new Promise<void>((resolve) => {
      if (save.stream.closed) return resolve();
      save.stream.once('close', () => resolve());
      save.stream.destroy();
    });
    try {
      await unlink(save.partPath);
    } catch {
      // Best effort — a stray .part is harmless and never masquerades as the file.
    }
  });

  handleInvoke('chickadee:show-file-in-folder', (_e, transferId: unknown): void => {
    const path = completed.get(clampString(transferId, MAX_ID_LEN));
    if (path) shell.showItemInFolder(path);
  });

  app.on('will-quit', () => {
    for (const save of saves.values()) {
      save.stream.destroy();
      try {
        unlinkSync(save.partPath);
      } catch {
        // The fd may still be closing on a hard quit; a leftover .part is acceptable.
      }
    }
    saves.clear();
    batchDirs.clear();
    fileBatch.clear();
    topDirs.clear();
  });
}
