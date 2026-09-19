import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { app, dialog } from 'electron';
import type { BrowserWindow } from 'electron';
import {
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  isStoredTrim,
  normalizeClipTrim,
  sanitizeContentHash,
  type SoundboardEditResult,
  type SoundboardLibrary,
  type SoundboardLibraryEdit,
  type SoundboardStorageStats,
} from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';
import { sha256Hex } from './soundboardHash';
import {
  CACHE_EXT,
  SUPPORTED_AUDIO_EXTENSIONS,
  addIngestedClip,
  applyLibraryEdit,
  applyTrimResult,
  clipFileHashes,
  deriveClipName,
  defaultGroups,
  normalizeManifestFile,
  reconcileMissingFiles,
} from './soundboardLibraryLogic';
import { transcodeClip, type TranscodeProfile } from './soundboardTranscode';
import {
  abortCacheWrite,
  beginCacheWrite,
  cacheDir,
  cachePath,
  cacheHasMany,
  clearSyncedCache,
  configureSoundboardCache,
  destroyCacheWrites,
  endCacheWrite,
  readCachedClip,
  removeCachedClip,
  storageStats,
  sweepCache,
  writeCacheChunk,
} from './soundboardCache';
import { handleInvoke } from './ipcHandle';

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
/** A second trim of a clip while ffmpeg runs would cut from a base the first is about to replace. */
const trimsInFlight = new Set<string>();

/**
 * Writes back on LOAD when the file isn't already in the shape persistManifest
 * produces, so normalizeManifestFile's repairs (dropped entries, orphan clips
 * reparented) reach disk. The manifest is otherwise written on user EDIT alone,
 * so without this a load-time normalization never settles on a machine whose
 * soundboard nobody touches — which is what made the 0.6.4 group rename
 * undeletable until a release carrying this had shipped. Comparing the
 * serialized round-trip rather than probing per field covers every
 * normalization at once.
 */
function loadManifest(): void {
  try {
    const raw = readFileSync(manifestPath(), 'utf8');
    const loaded = normalizeManifestFile(JSON.parse(raw));
    library = loaded ?? { clips: [], groups: defaultGroups() };
    if (loaded && serializeManifest() !== raw) persistManifest();
  } catch {
    library = { clips: [], groups: defaultGroups() };
  }
}

function serializeManifest(): string {
  return JSON.stringify({ clips: library.clips, groups: library.groups });
}

function persistManifest(): void {
  try {
    // loadManifest() resets to an empty library on any parse failure, so a torn
    // write would orphan every cached clip, not merely lose this change.
    atomicWriteFileSync(manifestPath(), serializeManifest());
  } catch {
    // Best-effort: a failed write only loses this change, not the live list.
  }
}

let mainWindow: BrowserWindow | null = null;

export function setSoundboardMainWindow(w: BrowserWindow | null): void {
  mainWindow = w;
}

function pushToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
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
  for (const hash of unlinks) await removeCachedClip(hash);
}

async function edit(change: SoundboardLibraryEdit): Promise<SoundboardEditResult> {
  const step = applyLibraryEdit(library, change, randomUUID);
  if (step.library !== library) await commit(step.library, step.unlink);
  return step.result;
}

const REJECTED: SoundboardEditResult = { ok: false };

/** `created` is false when identical processed content was already cached (e.g. re-adding the same clip). */
async function transcodeIntoCache(
  srcPath: string,
  profile: TranscodeProfile,
): Promise<{ hash: string; durationMs: number; sizeBytes: number; created: boolean }> {
  const tempOutputPath = join(cacheDir(), `.tmp-${randomUUID()}${CACHE_EXT}`);
  try {
    const result = await transcodeClip(srcPath, tempOutputPath, profile, () => {});
    const bytes = await readFile(tempOutputPath);
    const hash = await sha256Hex(bytes);
    const finalPath = cachePath(hash);
    const created = !existsSync(finalPath);
    if (created) await rename(tempOutputPath, finalPath);
    else await unlink(tempOutputPath).catch(() => {});
    return { hash, durationMs: result.durationMs, sizeBytes: bytes.length, created };
  } catch (err) {
    await unlink(tempOutputPath).catch(() => {});
    throw err;
  }
}

/** Straight from the picked file's own path — no copy step, same as main/customSfx.ts. */
async function ingestPickedFile(
  srcPath: string,
): Promise<{ hash: string; name: string; durationMs: number; sizeBytes: number } | { error: string }> {
  try {
    const { hash, durationMs, sizeBytes } = await transcodeIntoCache(srcPath, 'soundboard');
    return { hash, name: deriveClipName(srcPath.split(/[/\\]/).pop() ?? 'sound'), durationMs, sizeBytes };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

const LIBRARY_FULL = `Sound library is full (${MAX_LOCAL_SOUNDBOARD_CLIPS}/${MAX_LOCAL_SOUNDBOARD_CLIPS}). Remove a clip to add more.`;

/**
 * Shared by the "Add Sound" dialog and a direct OS file drop, so both entry
 * points get identical cap/dedupe/error handling. Sequential because ffmpeg is a
 * real child-process spawn and a large multi-select shouldn't fan out unbounded
 * transcodes. One file failing doesn't abort the rest. Each clip lands in the
 * library as it is when that clip is ready, and the batch commits once, so a
 * pick is one broadcast however many files it holds.
 */
async function ingestFilesIntoGroup(filePaths: string[], groupId: unknown): Promise<{ errors: string[] }> {
  const errors: string[] = [];
  let changed = false;
  for (const src of filePaths) {
    if (library.clips.length >= MAX_LOCAL_SOUNDBOARD_CLIPS) {
      errors.push(LIBRARY_FULL);
      break; // stop before wasting an ffmpeg spawn on a pick that can't be added
    }
    const outcome = await ingestPickedFile(src);
    if ('error' in outcome) {
      errors.push(`${src.split(/[/\\]/).pop() ?? 'file'}: ${outcome.error}`);
      continue;
    }
    const step = addIngestedClip(library, outcome, groupId);
    if (step.result === 'added') {
      library = step.library;
      changed = true;
    } else if (step.result === 'full') {
      errors.push(LIBRARY_FULL);
      break;
    } else {
      // Reported rather than dropped silently, or the pick appears to do nothing.
      errors.push(`${outcome.name}: already in your library.`);
    }
  }
  if (changed) await commit(library);
  return { errors };
}

// Peer-synced clips deliberately have no manifest entry, which meant nothing
// could ever delete them: removeClip only unlinks manifest-backed hashes. The
// scan + sweep below bounds them, using each file's mtime as its last-used
// timestamp rather than a second index that could drift from the bytes.

export function configureSoundboard(): void {
  loadManifest();
  configureSoundboardCache(() => clipFileHashes(library.clips));
  // Fire-and-forget: a directory scan must never delay window creation. Repairs
  // manifest rows whose cache file is gone — they would otherwise stay listed
  // forever and silently no-op on play. Safe before the window exists: the push
  // no-ops until it does, and the renderer's listLibrary() on mount reads the
  // repaired library.
  void sweepCache().then((missing) => {
    if (missing.length > 0) void commit({ ...library, clips: reconcileMissingFiles(library.clips, missing) });
  });

  handleInvoke('chickadee:soundboard-add-files', async (_e, groupId: unknown): Promise<{ errors: string[] }> => {
    if (!mainWindow || mainWindow.isDestroyed()) return { errors: [] };
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Add sounds',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: [...SUPPORTED_AUDIO_EXTENSIONS].map((ext) => ext.slice(1)) }],
    });
    if (canceled) return { errors: [] };
    return ingestFilesIntoGroup(filePaths, groupId);
  });

  handleInvoke(
    'chickadee:soundboard-add-files-from-paths',
    async (_e, paths: unknown, groupId: unknown): Promise<{ errors: string[] }> => {
      if (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => typeof p === 'string')) return { errors: [] };
      const filePaths = paths as string[];
      const errors: string[] = [];
      const supported = filePaths.filter((src) => {
        const dot = src.lastIndexOf('.');
        const ext = dot === -1 ? '' : src.slice(dot).toLowerCase();
        const ok = SUPPORTED_AUDIO_EXTENSIONS.has(ext);
        if (!ok) errors.push(`${src.split(/[/\\]/).pop() ?? 'file'}: unsupported file type`);
        return ok;
      });
      const result = await ingestFilesIntoGroup(supported, groupId);
      return { errors: [...errors, ...result.errors] };
    },
  );

  handleInvoke('chickadee:soundboard-list-library', (): SoundboardLibrary => library);

  handleInvoke('chickadee:soundboard-create-group', (_e, name: unknown) =>
    typeof name === 'string' ? edit({ type: 'create-group', name }) : REJECTED,
  );

  handleInvoke('chickadee:soundboard-rename-group', (_e, id: unknown, name: unknown) =>
    typeof id === 'string' && typeof name === 'string' ? edit({ type: 'rename-group', id, name }) : REJECTED,
  );

  // Deleting the LAST group drops its clips (see deleteGroup), so this is the
  // one path besides remove-clip that has cache files to unlink.
  handleInvoke('chickadee:soundboard-delete-group', (_e, id: unknown) =>
    typeof id === 'string' ? edit({ type: 'delete-group', id }) : REJECTED,
  );

  handleInvoke('chickadee:soundboard-set-clip-shared', (_e, hash: unknown, shared: unknown) => {
    const h = sanitizeContentHash(hash);
    return h && typeof shared === 'boolean' ? edit({ type: 'set-clip-shared', hash: h, shared }) : REJECTED;
  });

  // The bulk arm of the same switch: ONE edit for the whole group, so a "share
  // all of these" click costs one persist and one space-wide broadcast. It fills
  // to the cap instead of refusing, so `skipped` — not an error — is what the
  // renderer reports.
  handleInvoke('chickadee:soundboard-set-group-shared', (_e, id: unknown, shared: unknown) =>
    typeof id === 'string' && typeof shared === 'boolean' ? edit({ type: 'set-group-shared', id, shared }) : REJECTED,
  );

  handleInvoke('chickadee:soundboard-move-clip', (_e, hash: unknown, groupId: unknown, beforeHash: unknown) => {
    const h = sanitizeContentHash(hash);
    if (!h || typeof groupId !== 'string') return REJECTED;
    if (typeof beforeHash !== 'string' && beforeHash !== null && beforeHash !== undefined) return REJECTED;
    return edit({ type: 'move-clip', hash: h, groupId, beforeHash: beforeHash ?? null });
  });

  // Group order decides which block of hotkey positions each group
  // occupies (see activeClips' ordering contract) — behaviour, not presentation.
  handleInvoke('chickadee:soundboard-reorder-group', (_e, id: unknown, beforeId: unknown) => {
    if (typeof id !== 'string') return REJECTED;
    if (typeof beforeId !== 'string' && beforeId !== null && beforeId !== undefined) return REJECTED;
    return edit({ type: 'reorder-group', id, beforeId: beforeId ?? null });
  });

  handleInvoke('chickadee:soundboard-rename-clip', (_e, hash: unknown, name: unknown) => {
    const h = sanitizeContentHash(hash);
    return h && typeof name === 'string' ? edit({ type: 'rename-clip', hash: h, name }) : REJECTED;
  });

  // `icon: null` clears the clip's icon (the picker's "None" cell); any other
  // value must be an allowlisted name or the call is a no-op.
  handleInvoke('chickadee:soundboard-set-clip-icon', (_e, hash: unknown, icon: unknown) => {
    const h = sanitizeContentHash(hash);
    return h && (icon === null || typeof icon === 'string') ? edit({ type: 'set-clip-icon', hash: h, icon }) : REJECTED;
  });

  // `color: null` or `''` clears the clip's custom accent color; any other
  // value must be a valid #rrggbb hex string.
  handleInvoke('chickadee:soundboard-set-clip-color', (_e, hash: unknown, color: unknown) => {
    const h = sanitizeContentHash(hash);
    return h && (color === null || typeof color === 'string') ? edit({ type: 'set-clip-color', hash: h, color }) : REJECTED;
  });

  handleInvoke('chickadee:soundboard-remove-clip', (_e, hash: unknown) => {
    const h = sanitizeContentHash(hash);
    return h ? edit({ type: 'remove-clip', hash: h }) : REJECTED;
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
            : await transcodeIntoCache(cachePath(baseHash), { ...selection, fullMs: durationMs });
        const audio = { hash: cut.hash, durationMs: cut.durationMs, sizeBytes: cut.sizeBytes };
        // Applied to the CURRENT library, which may have changed during the await.
        const step = applyTrimResult(library, clip.hash, audio, selection === 'full' ? null : { ...selection, original });
        if (step.result !== 'ok') {
          if (cut.created) await removeCachedClip(cut.hash);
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
  // clips written through useSoundboardSync.

  /**
   * Index-aligned with the input — the contract every caller relies on. Every
   * call site is inherently a batch, so a per-hash channel meant up to ~84 IPC
   * round-trips for one question. `access` rather than `existsSync` because a
   * synchronous stat here blocks the main process and everything queued on it.
   */
  handleInvoke('chickadee:soundboard-cache-has-many', (_e, hashes: unknown): Promise<boolean[]> => cacheHasMany(hashes));

  handleInvoke('chickadee:soundboard-cache-read', async (_e, hash: unknown): Promise<Uint8Array | null> => {
    const h = sanitizeContentHash(hash);
    return h ? readCachedClip(h) : null;
  });

  handleInvoke('chickadee:soundboard-storage-stats', (): Promise<SoundboardStorageStats> => storageStats());

  handleInvoke('chickadee:soundboard-clear-synced', async (): Promise<SoundboardStorageStats> => {
    await clearSyncedCache();
    // The renderer's sync hook caches "already have this hash" in memory, so
    // without this it would never re-request what was just deleted (peer clips
    // would stay dim until an app restart). It clears those sets and re-plans.
    pushToRenderer('chickadee:soundboard-cache-cleared', null);
    return storageStats();
  });

  handleInvoke('chickadee:soundboard-cache-begin-write', (_e, hash: unknown): boolean => beginCacheWrite(hash));

  handleInvoke('chickadee:soundboard-cache-write-chunk', (_e, hash: unknown, chunk: unknown): Promise<void> =>
    writeCacheChunk(hash, chunk),
  );

  handleInvoke('chickadee:soundboard-cache-end-write', async (_e, hash: unknown): Promise<void> => {
    const h = await endCacheWrite(hash);
    // The panel probes the cache once per advertised hash SET, which a completed
    // fetch doesn't change — without this its tiles stay dim at "syncing..."
    // until the peer roster moves or the panel remounts.
    pushToRenderer('chickadee:soundboard-cache-added', h);
  });

  handleInvoke('chickadee:soundboard-cache-abort-write', (_e, hash: unknown): Promise<void> => abortCacheWrite(hash));

  app.on('will-quit', destroyCacheWrites);
}
