import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { app, dialog, shell } from 'electron';
import {
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  isStoredTrim,
  normalizeClipTrim,
  sanitizeContentHash,
  sanitizeSaveFileName,
  type SoundboardEditResult,
  type SoundboardExportResult,
  type SoundboardLibrary,
  type SoundboardLibraryEdit,
  type SoundboardStorageStats,
} from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';
import { sha256Hex } from './soundboardHash';
import {
  CACHE_EXT,
  MAX_SYNCED_CACHE_BYTES,
  SUPPORTED_AUDIO_EXTENSIONS,
  SYNCED_CLIP_TTL_MS,
  addIngestedClip,
  applyLibraryEdit,
  applyTrimResult,
  clipFileHashes,
  deriveClipName,
  defaultGroups,
  normalizeManifestFile,
  parseExportRequest,
  parseLibraryEdit,
  planClipExport,
  reconcileMissingFiles,
} from './soundboardLibraryLogic';
import type { TranscodeProfile } from '../ipc/channels';
import { importErrorMessage, transcodeClip } from './soundboardTranscode';
import { createContentCache } from './contentCache';
import { autoSaveDir } from './fileTransfer';
import { availableDirName } from './fileTransferLogic';
import { handleInvoke } from './ipcHandle';
import { loadJsonStore } from './jsonStore';
import { getMainWindow, oneDialogAtATime, pushToRenderer } from './mainWindow';

/**
 * A content-addressed cache shared by local ingest AND P2P-synced clips, plus
 * the manifest of "my own" clips. All filesystem and process work lives here;
 * the sandboxed renderer only ever sees opaque hashes and clip metadata over
 * IPC, mirroring main/fileTransfer.ts's split. Every decision about the library
 * is a pure step in soundboardLibraryLogic.ts, testable without Electron, so
 * what is left here is IO and one commit.
 */

function manifestPath(): string {
  return join(app.getPath('userData'), 'soundboard-manifest.json');
}

let library: SoundboardLibrary = { clips: [], groups: [] };
let manifestDamaged = false;
let manifestWritable = true;

/**
 * Keeps every file an entry references. Peers' clips are the evictable rest:
 * they have no manifest entry, so nothing else would ever delete them. With
 * the manifest damaged, any cached clip may be one of ours, so all are kept.
 */
const clips = createContentCache(
  'soundboard-cache',
  [CACHE_EXT],
  { ttlMs: SYNCED_CLIP_TTL_MS, maxBytes: MAX_SYNCED_CACHE_BYTES },
  () => (manifestDamaged ? 'all' : clipFileHashes(library.clips)),
);

/** For a renderer that reloaded: a fetch it left open would otherwise hold its hash until restart. */
export const abortClipWrites = (): Promise<void> => clips.abortWrites();

async function storageStats(): Promise<SoundboardStorageStats> {
  const { keptBytes, evictableBytes, evictableCount } = await clips.stats();
  return { ownBytes: keptBytes, syncedBytes: evictableBytes, syncedCount: evictableCount };
}

/** A second trim of a clip while the transcode runs would cut from a base the first is about to replace. */
const trimsInFlight = new Set<string>();

/**
 * Writes back on LOAD when the file isn't already in the shape persistManifest
 * produces, so normalizeManifestFile's repairs (dropped entries, orphan clips
 * reparented) reach disk. The manifest is otherwise written on user EDIT alone,
 * so without this a load-time normalization never settles on a machine whose
 * soundboard nobody touches, which is what made the 0.6.4 group rename
 * undeletable until a release carrying this had shipped. Comparing the
 * serialized round-trip rather than probing per field covers every
 * normalization at once.
 */
function loadManifest(): void {
  const loaded = loadJsonStore(manifestPath(), 'sound library', normalizeManifestFile, app.getVersion());
  manifestDamaged = loaded.damaged;
  manifestWritable = loaded.writable;
  library = loaded.value ?? { clips: [], groups: defaultGroups() };
  if (loaded.value && serializeManifest() !== loaded.raw) persistManifest();
}

function serializeManifest(): string {
  return JSON.stringify({ clips: library.clips, groups: library.groups, writtenBy: app.getVersion() });
}

function persistManifest(): void {
  if (!manifestWritable) return;
  try {
    atomicWriteFileSync(manifestPath(), serializeManifest());
  } catch {
    // Best-effort: a failed write only loses this change, not the live list.
  }
}

/**
 * The one order every change takes: persist, push, then delete the files no
 * entry references any more. The manifest is the source of truth and an unlink
 * is best effort, so a failed one must never leave a listed clip with no bytes.
 * Clips and groups are pushed as one value, since the cap math reads them as a
 * pair.
 */
async function commit(next: SoundboardLibrary, unlinks: readonly string[] = []): Promise<void> {
  library = next;
  persistManifest();
  pushToRenderer('chickadee:soundboard-manifest-changed', library);
  for (const hash of unlinks) await clips.remove(hash);
}

async function edit(change: SoundboardLibraryEdit): Promise<SoundboardEditResult> {
  const step = applyLibraryEdit(library, change, randomUUID);
  if (step.library !== library) await commit(step.library, step.unlink);
  return step.result;
}

const INVALID: SoundboardEditResult = { ok: false, error: 'invalid' };

/** `created` is false when identical processed content was already cached (e.g. re-adding the same clip). */
async function transcodeIntoCache(
  srcPath: string,
  profile: TranscodeProfile,
): Promise<{ hash: string; durationMs: number; sizeBytes: number; created: boolean }> {
  const tempOutputPath = clips.tempPath(CACHE_EXT);
  try {
    const result = await transcodeClip(srcPath, tempOutputPath, profile);
    const bytes = await readFile(tempOutputPath);
    const hash = await sha256Hex(bytes);
    const finalPath = clips.path(hash);
    const created = !existsSync(finalPath);
    if (created) await rename(tempOutputPath, finalPath);
    // Not awaited: until the caller lists this hash, a peer's copy of it is evictable by Clear or the byte cap.
    else void unlink(tempOutputPath).catch(() => {});
    return { hash, durationMs: result.durationMs, sizeBytes: bytes.length, created };
  } catch (err) {
    await unlink(tempOutputPath).catch(() => {});
    throw err;
  }
}

/** Straight from the picked file's own path, no copy step, same as main/customSfx.ts. */
async function ingestPickedFile(
  srcPath: string,
): Promise<{ hash: string; name: string; durationMs: number; sizeBytes: number } | { error: string }> {
  try {
    const { hash, durationMs, sizeBytes } = await transcodeIntoCache(srcPath, 'soundboard');
    return { hash, name: deriveClipName(srcPath.split(/[/\\]/).pop() ?? 'sound'), durationMs, sizeBytes };
  } catch (err) {
    return { error: importErrorMessage(err) };
  }
}

const LIBRARY_FULL = `Sound library is full (${MAX_LOCAL_SOUNDBOARD_CLIPS}/${MAX_LOCAL_SOUNDBOARD_CLIPS}). Remove a clip to add more.`;

/**
 * Shared by the "Add Sound" dialog and a direct OS file drop, so both entry
 * points get identical cap/dedupe/error handling. Sequential because each transcode
 * decodes and encodes on the renderer's main thread and a large multi-select
 * shouldn't fan out unbounded. One file failing doesn't abort the rest. Each clip lands in the
 * library as it is when that clip is ready, and the batch commits once, so a
 * pick is one broadcast however many files it holds.
 */
type AddResult = { errors: string[]; capped: number };

async function ingestFilesIntoGroup(filePaths: string[], groupId: unknown, activate: boolean): Promise<AddResult> {
  const errors: string[] = [];
  let changed = false;
  let capped = 0;
  for (const src of filePaths) {
    if (library.clips.length >= MAX_LOCAL_SOUNDBOARD_CLIPS) {
      errors.push(LIBRARY_FULL);
      break; // stop before wasting a transcode on a pick that can't be added
    }
    const outcome = await ingestPickedFile(src);
    if ('error' in outcome) {
      errors.push(`${src.split(/[/\\]/).pop() ?? 'file'}: ${outcome.error}`);
      continue;
    }
    const step = addIngestedClip(library, outcome, groupId, activate);
    if (step.result === 'added' || step.result === 'capped') {
      library = step.library;
      changed = true;
      if (step.result === 'capped') capped++;
    } else if (step.result === 'full') {
      errors.push(LIBRARY_FULL);
      break;
    } else {
      // Reported rather than dropped silently, or the pick appears to do nothing.
      errors.push(`${outcome.name}: already in your library.`);
    }
  }
  if (changed) await commit(library);
  return { errors, capped };
}

export function configureSoundboard(): Promise<void> {
  loadManifest();
  // Fire-and-forget (returned only for tests): a directory scan must never delay
  // window creation. Repairs manifest rows whose cache file is gone: they would
  // otherwise stay listed forever and silently no-op on play. Safe before the
  // window exists: the push no-ops until it does, and the renderer's
  // listLibrary() on mount reads the repaired library.
  const swept = clips.init().then(async (missing) => {
    if (missing.length > 0) await commit({ ...library, clips: reconcileMissingFiles(library.clips, missing) });
  });

  handleInvoke('chickadee:soundboard-add-files', async (_e, groupId: unknown, activate: unknown): Promise<AddResult> => {
    const win = getMainWindow();
    if (!win) return { errors: [], capped: 0 };
    const { canceled, filePaths } = await oneDialogAtATime(() => dialog.showOpenDialog(win, {
      title: 'Add sounds',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: [...SUPPORTED_AUDIO_EXTENSIONS].map((ext) => ext.slice(1)) }],
    }));
    if (canceled) return { errors: [], capped: 0 };
    return ingestFilesIntoGroup(filePaths, groupId, activate === true);
  });

  handleInvoke(
    'chickadee:soundboard-add-files-from-paths',
    async (_e, paths: unknown, groupId: unknown, activate: unknown): Promise<AddResult> => {
      if (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => typeof p === 'string')) return { errors: [], capped: 0 };
      const filePaths = paths as string[];
      const errors: string[] = [];
      const supported = filePaths.filter((src) => {
        const name = src.split(/[/\\]/).pop() ?? 'file';
        // Drive-letter paths only: opening a UNC or device path makes Windows sign in to that host as the user.
        if (!/^[a-z]:[/\\]/i.test(src)) {
          errors.push(`${name}: not a file on this PC`);
          return false;
        }
        const dot = src.lastIndexOf('.');
        const ext = dot === -1 ? '' : src.slice(dot).toLowerCase();
        const ok = SUPPORTED_AUDIO_EXTENSIONS.has(ext);
        if (!ok) errors.push(`${name}: unsupported file type`);
        return ok;
      });
      const result = await ingestFilesIntoGroup(supported, groupId, activate === true);
      return { errors: [...errors, ...result.errors], capped: result.capped };
    },
  );

  handleInvoke('chickadee:soundboard-list-library', (): SoundboardLibrary => library);

  handleInvoke('chickadee:soundboard-edit', (_e, raw: unknown) => {
    const change = parseLibraryEdit(raw);
    return change ? edit(change) : INVALID;
  });

  // Cuts from the untrimmed original, never from the current cut, so a clip is
  // one re-encode away from its source however often it is re-trimmed.
  handleInvoke(
    'chickadee:soundboard-trim-clip',
    async (_e, hash: unknown, range: unknown): Promise<{ ok: true } | { ok: false; error: 'invalid' | 'duplicate' | 'failed' }> => {
      const h = sanitizeContentHash(hash);
      const clip = library.clips.find((c) => c.hash === h);
      if (!clip || trimsInFlight.has(clip.hash)) return { ok: false, error: 'invalid' };
      const { hash: baseHash, durationMs, sizeBytes } = clip.trim?.original ?? clip;
      const original = { hash: baseHash, durationMs, sizeBytes };
      const selection = normalizeClipTrim(range, durationMs);
      if (selection === null) return { ok: false, error: 'invalid' };
      if (isStoredTrim(clip, selection)) return { ok: true };
      trimsInFlight.add(clip.hash);
      try {
        // The input path is derived from a sanitized hash, never taken from the renderer.
        const cut =
          selection === 'full'
            ? { ...original, created: false }
            : await transcodeIntoCache(clips.path(baseHash), { ...selection, fullMs: durationMs });
        const audio = { hash: cut.hash, durationMs: cut.durationMs, sizeBytes: cut.sizeBytes };
        // Applied to the CURRENT library, which may have changed during the await.
        const step = applyTrimResult(library, clip.hash, audio, selection === 'full' ? null : { ...selection, original });
        if (step.result !== 'ok') {
          if (cut.created) await clips.remove(cut.hash);
          return { ok: false, error: step.result === 'duplicate' ? 'duplicate' : 'failed' };
        }
        await commit(step.library, step.unlink);
        return { ok: true };
      } catch {
        return { ok: false, error: 'failed' };
      } finally {
        trimsInFlight.delete(clip.hash);
      }
    },
  );

  // Content-addressed cache IO, shared by local ingest output and by P2P-synced
  // clips written through useSoundboardSync. A per-hash probe channel meant up
  // to ~84 IPC round-trips for one question, so the probe takes a batch.
  handleInvoke('chickadee:soundboard-cache-has-many', (_e, hashes: unknown): Promise<boolean[]> => clips.hasMany(hashes));
  handleInvoke('chickadee:soundboard-cache-read', (_e, hash: unknown): Promise<Uint8Array | null> => clips.read(hash));
  handleInvoke('chickadee:soundboard-storage-stats', storageStats);

  handleInvoke('chickadee:soundboard-clear-synced', async (): Promise<SoundboardStorageStats> => {
    await clips.clear();
    // The renderer's sync hook caches "already have this hash" in memory, so
    // without this it would never re-request what was just deleted (peer clips
    // would stay dim until an app restart). It clears those sets and re-plans.
    pushToRenderer('chickadee:soundboard-cache-cleared');
    return storageStats();
  });

  handleInvoke('chickadee:soundboard-export', async (_e, raw: unknown): Promise<SoundboardExportResult | null> => {
    const request = parseExportRequest(raw);
    const win = getMainWindow();
    if (!request || !win) return null;
    if (request.kind === 'clip') {
      const clip = library.clips.find((c) => c.hash === request.hash);
      if (!clip) return null;
      const { canceled, filePath } = await oneDialogAtATime(() => dialog.showSaveDialog(win, {
        title: 'Export sound',
        defaultPath: join(autoSaveDir(), `${sanitizeSaveFileName(clip.name)}${CACHE_EXT}`),
        filters: [{ name: 'MP3', extensions: ['mp3'] }],
      }));
      if (canceled || !filePath) return null;
      try {
        await copyFile(clips.path(clip.hash), filePath);
      } catch {
        return { exported: 0, skipped: 1 };
      }
      shell.showItemInFolder(filePath);
      return { exported: 1, skipped: 0 };
    }
    const { root, files } = planClipExport(library, request);
    if (files.length === 0) return null;
    const { canceled, filePaths } = await oneDialogAtATime(() => dialog.showOpenDialog(win, {
      title: 'Export sounds to',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: autoSaveDir(),
    }));
    const parent = canceled ? undefined : filePaths[0];
    if (!parent) return null;
    const dir = join(parent, availableDirName(root, (name) => existsSync(join(parent, name))));
    let exported = 0;
    for (const { relPath, hash } of files) {
      const dest = join(dir, ...relPath);
      try {
        await mkdir(dirname(dest), { recursive: true });
        await copyFile(clips.path(hash), dest);
        exported++;
      } catch {
        // A synced clip still on its way, or one swept since it was advertised.
      }
    }
    if (exported > 0) shell.showItemInFolder(dir);
    else await rm(dir, { recursive: true, force: true });
    return { exported, skipped: files.length - exported };
  });

  handleInvoke('chickadee:soundboard-cache-begin-write', (_e, hash: unknown): boolean => clips.beginWrite(hash));
  handleInvoke('chickadee:soundboard-cache-write-chunk', (_e, hash: unknown, chunk: unknown): Promise<void> =>
    clips.writeChunk(hash, chunk),
  );

  handleInvoke('chickadee:soundboard-cache-end-write', async (_e, hash: unknown): Promise<void> => {
    const h = await clips.endWrite(hash);
    // A peer's press can beat its clip here; the renderer holds it and replays on this.
    pushToRenderer('chickadee:soundboard-cache-added', h);
  });

  handleInvoke('chickadee:soundboard-cache-abort-write', (_e, hash: unknown): Promise<void> => clips.abortWrite(hash));

  app.on('will-quit', clips.destroy);
  return swept;
}
