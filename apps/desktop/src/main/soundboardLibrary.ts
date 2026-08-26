import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, type WriteStream } from 'node:fs';
import { access, readFile, readdir, rename, stat, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { app, dialog, ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  UNCATEGORIZED_CATEGORY_ID,
  canMoveClipToCategory,
  clampString,
  sanitizeSoundboardHash,
  type SoundboardCategory,
  type SoundboardLibraryClip,
  type SoundboardStorageStats,
} from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';
import { sha256Hex } from './soundboardHash';
import {
  CACHE_EXT,
  SUPPORTED_AUDIO_EXTENSIONS,
  addManifestClip,
  createCategory,
  deleteCategory,
  deriveClipName,
  ensureUncategorizedCategory,
  moveClipToCategory,
  normalizeCategoryEntry,
  normalizeManifestEntry,
  partitionCache,
  planCacheSweep,
  planSyncedEviction,
  reconcileOrphanCategories,
  renameCategory,
  reorderCategory,
  renameClip,
  setCategoryShared,
  setClipColor,
  setClipIcon,
  type CacheFileEntry,
} from './soundboardLibraryLogic';
import { transcodeClip } from './soundboardTranscode';

/**
 * A content-addressed cache shared by local ingest AND P2P-synced clips, plus
 * the manifest of "my own" clips. All filesystem and process work lives here;
 * the sandboxed renderer only ever sees opaque hashes and clip metadata over
 * IPC, mirroring main/fileTransfer.ts's split. Pure decisions live in
 * soundboardLibraryLogic.ts so they are testable without Electron.
 */

function cacheDir(): string {
  return join(app.getPath('userData'), 'soundboard-cache');
}

function cachePath(hash: string): string {
  return join(cacheDir(), `${hash}${CACHE_EXT}`);
}

function manifestPath(): string {
  return join(app.getPath('userData'), 'soundboard-manifest.json');
}

interface SoundboardManifestFile {
  clips: SoundboardLibraryClip[];
  categories: SoundboardCategory[];
}

let manifest: SoundboardLibraryClip[] = [];
let categories: SoundboardCategory[] = [];

function loadManifest(): void {
  try {
    const parsed: unknown = JSON.parse(readFileSync(manifestPath(), 'utf8'));
    const p = parsed as Partial<SoundboardManifestFile> | null;
    // An old bare-array (pre-category) manifest fails this guard and loads empty
    // — the intended drop-on-load behaviour, no migration.
    if (!p || typeof p !== 'object' || Array.isArray(p) || !Array.isArray(p.clips) || !Array.isArray(p.categories)) {
      manifest = [];
      categories = ensureUncategorizedCategory([]);
      return;
    }
    // Ordering: ensureUncategorizedCategory must guarantee the default exists
    // before reconcileOrphanCategories resets clips left dangling by a dropped
    // category.
    const loadedCategories = ensureUncategorizedCategory(
      p.categories.map(normalizeCategoryEntry).filter((c): c is SoundboardCategory => c !== null),
    );
    const loadedClips = p.clips.map(normalizeManifestEntry).filter((e): e is SoundboardLibraryClip => e !== null);
    categories = loadedCategories;
    manifest = reconcileOrphanCategories(loadedClips, loadedCategories);
  } catch {
    manifest = [];
    categories = ensureUncategorizedCategory([]);
  }
}

function persistManifest(): void {
  try {
    const file: SoundboardManifestFile = { clips: manifest, categories };
    // loadManifest() resets to an empty library on any parse failure, so a torn
    // write would orphan every cached clip, not merely lose this change.
    atomicWriteFileSync(manifestPath(), JSON.stringify(file));
  } catch {
    // Best-effort: a failed write only loses this change, not the live list.
  }
}

interface ActiveCacheWrite {
  stream: WriteStream;
  partPath: string;
  finalPath: string;
  failed: Error | null;
}

/** hash -> open .part write stream for an in-progress P2P-synced clip. */
const cacheWrites = new Map<string, ActiveCacheWrite>();
let mainWindow: BrowserWindow | null = null;

export function setSoundboardMainWindow(w: BrowserWindow | null): void {
  mainWindow = w;
}

function pushToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function pushManifestChanged(): void {
  // Both arrays together, so the renderer's state is never one tick out of sync
  // — the cap math reads clips and categories as a pair.
  pushToRenderer('chickadee:soundboard-manifest-changed', { clips: manifest.slice(), categories: categories.slice() });
}

/** Straight from the picked file's own path — no copy step, same as main/customSfx.ts. */
async function ingestPickedFile(
  srcPath: string,
): Promise<{ hash: string; name: string; durationMs: number; sizeBytes: number } | { error: string }> {
  const tempOutputPath = join(cacheDir(), `.tmp-${randomUUID()}${CACHE_EXT}`);
  try {
    const result = await transcodeClip(srcPath, tempOutputPath, 'soundboard', () => {});
    const bytes = await readFile(tempOutputPath);
    const hash = await sha256Hex(bytes);
    const finalPath = cachePath(hash);
    if (existsSync(finalPath)) {
      // Identical processed content already cached (e.g. re-adding the same clip).
      await unlink(tempOutputPath).catch(() => {});
    } else {
      await rename(tempOutputPath, finalPath);
    }
    return {
      hash,
      name: deriveClipName(srcPath.split(/[/\\]/).pop() ?? 'sound'),
      durationMs: result.durationMs,
      sizeBytes: bytes.length,
    };
  } catch (err) {
    await unlink(tempOutputPath).catch(() => {});
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** A stale id (deleted mid-picker) falls back to Uncategorized rather than erroring. */
function resolveTargetCategory(categoryId: unknown): { id: string; name: string } {
  const id = typeof categoryId === 'string' && categories.some((c) => c.id === categoryId) ? categoryId : UNCATEGORIZED_CATEGORY_ID;
  return { id, name: categories.find((c) => c.id === id)?.name ?? 'Uncategorized' };
}

/**
 * Shared by the "Add Sound" dialog and a direct OS file drop, so both entry
 * points get identical cap/dedupe/error handling. Sequential because ffmpeg is a
 * real child-process spawn and a large multi-select shouldn't fan out unbounded
 * transcodes. One file failing doesn't abort the rest.
 */
async function ingestFilesIntoCategory(filePaths: string[], target: { id: string; name: string }): Promise<{ errors: string[] }> {
  const errors: string[] = [];
  let changed = false;
  for (const src of filePaths) {
    if (manifest.length >= MAX_LOCAL_SOUNDBOARD_CLIPS) {
      errors.push(`Sound library is full (${MAX_LOCAL_SOUNDBOARD_CLIPS}/${MAX_LOCAL_SOUNDBOARD_CLIPS}) — remove a clip to add more.`);
      break; // stop before wasting an ffmpeg spawn on a pick that can't be added
    }
    const outcome = await ingestPickedFile(src);
    if ('error' in outcome) {
      errors.push(`${src.split(/[/\\]/).pop() ?? 'file'}: ${outcome.error}`);
      continue;
    }
    // Only a genuinely NEW hash needs the cap check: a re-add is a dedupe no-op,
    // and cap-checking it would wrongly report "category full".
    const isNewHash = !manifest.some((c) => c.hash === outcome.hash);
    if (isNewHash) {
      const capCheck = canMoveClipToCategory(manifest, categories, outcome.hash, target.id);
      if (!capCheck.ok) {
        errors.push(`Adding to "${target.name}" would exceed the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip active limit — unshare a category or pick another first.`);
        break; // the same target category's cap won't un-fail for the rest of this batch
      }
    }
    const added = addManifestClip(manifest, outcome, MAX_LOCAL_SOUNDBOARD_CLIPS, target.id);
    if (added.changed) {
      manifest = added.manifest;
      changed = true;
    } else if (added.error === 'cap') {
      errors.push(`Sound library is full (${MAX_LOCAL_SOUNDBOARD_CLIPS}/${MAX_LOCAL_SOUNDBOARD_CLIPS}) — remove a clip to add more.`);
      break;
    } else {
      // Reported rather than dropped silently, or the pick appears to do nothing.
      errors.push(`${outcome.name}: already in your library.`);
    }
  }
  if (changed) {
    persistManifest();
    pushManifestChanged();
  }
  return { errors };
}

// Peer-synced clips deliberately have no manifest entry, which meant nothing
// could ever delete them: removeClip only unlinks manifest-backed hashes. The
// scan + sweep below bounds them, using each file's mtime as its last-used
// timestamp rather than a second index that could drift from the bytes.

function manifestHashes(): Set<string> {
  return new Set(manifest.map((c) => c.hash));
}

/** Comfortably above any real call — a full room advertises ~84 clips. */
const MAX_CACHE_PROBE_BATCH = 256;

/** An unreadable directory or entry reads as absent; never throws. */
async function scanCacheDir(): Promise<CacheFileEntry[]> {
  let names: string[];
  try {
    names = await readdir(cacheDir());
  } catch {
    return [];
  }
  const entries = await Promise.all(
    names.map(async (name): Promise<CacheFileEntry | null> => {
      try {
        const info = await stat(join(cacheDir(), name));
        return info.isFile() ? { name, mtimeMs: info.mtimeMs, sizeBytes: info.size } : null;
      } catch {
        return null;
      }
    }),
  );
  return entries.filter((e): e is CacheFileEntry => e !== null);
}

async function unlinkAll(names: readonly string[]): Promise<void> {
  // A Windows sharing violation should skip that one file, not abort the sweep.
  await Promise.all(names.map((name) => unlink(join(cacheDir(), name)).catch(() => {})));
}

/**
 * Also drops manifest entries whose cache file is gone — they would otherwise
 * stay listed forever and silently no-op on play. Fire-and-forget: a slow
 * directory scan must never delay window creation.
 */
async function sweepCache(): Promise<void> {
  // BEFORE the scan, not after: a clip ingested while the scan is in flight has
  // no entry in `entries` yet, so planning against the newer manifest would
  // report it missing-on-disk and delete the row out from under a successful
  // add. Excluded, it is classified as synced and is far inside the TTL.
  const hashes = manifestHashes();
  const entries = await scanCacheDir();
  const plan = planCacheSweep(entries, hashes, Date.now());
  await unlinkAll(plan.unlink);
  if (plan.missingOwnHashes.length > 0) {
    const missing = new Set(plan.missingOwnHashes);
    manifest = manifest.filter((c) => !missing.has(c.hash));
    persistManifest();
    // Safe before the window exists: pushManifestChanged no-ops until it does,
    // and the renderer's listLibrary() on mount reads the reconciled manifest.
    pushManifestChanged();
  }
}

/**
 * sweepCache only runs at startup, so without this a peer flooding fresh clips
 * grows the cache unbounded until the app restarts. Debounced and single-flight
 * because accepted clips arrive in bursts and a directory scan per clip would be
 * wasteful; errors are swallowed so a locked file never surfaces as a failed
 * transfer.
 */
let budgetTimer: ReturnType<typeof setTimeout> | null = null;
let budgetRunning = false;

async function enforceSyncedBudget(): Promise<void> {
  if (budgetRunning) return;
  budgetRunning = true;
  try {
    const { synced } = partitionCache(await scanCacheDir(), manifestHashes());
    await unlinkAll(planSyncedEviction(synced).map((e) => e.name));
  } catch {
    // Best-effort: the startup sweep is the backstop.
  } finally {
    budgetRunning = false;
  }
}

function scheduleSyncedBudgetCheck(): void {
  if (budgetTimer) return;
  budgetTimer = setTimeout(() => {
    budgetTimer = null;
    void enforceSyncedBudget();
  }, 5_000);
}

async function storageStats(): Promise<SoundboardStorageStats> {
  const { own, synced } = partitionCache(await scanCacheDir(), manifestHashes());
  const sum = (entries: CacheFileEntry[]): number => entries.reduce((total, e) => total + e.sizeBytes, 0);
  return { ownBytes: sum(own), syncedBytes: sum(synced), syncedCount: synced.length };
}

export function configureSoundboard(): void {
  mkdirSync(cacheDir(), { recursive: true });
  loadManifest();
  void sweepCache();


  ipcMain.handle('chickadee:soundboard-add-files', async (_e, categoryId: unknown): Promise<{ errors: string[] }> => {
    if (!mainWindow || mainWindow.isDestroyed()) return { errors: [] };
    const target = resolveTargetCategory(categoryId);
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Add sounds',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: [...SUPPORTED_AUDIO_EXTENSIONS].map((ext) => ext.slice(1)) }],
    });
    if (canceled) return { errors: [] };
    return ingestFilesIntoCategory(filePaths, target);
  });

  ipcMain.handle(
    'chickadee:soundboard-add-files-from-paths',
    async (_e, paths: unknown, categoryId: unknown): Promise<{ errors: string[] }> => {
      if (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => typeof p === 'string')) return { errors: [] };
      const target = resolveTargetCategory(categoryId);
      const filePaths = paths as string[];
      const errors: string[] = [];
      const supported = filePaths.filter((src) => {
        const dot = src.lastIndexOf('.');
        const ext = dot === -1 ? '' : src.slice(dot).toLowerCase();
        const ok = SUPPORTED_AUDIO_EXTENSIONS.has(ext);
        if (!ok) errors.push(`${src.split(/[/\\]/).pop() ?? 'file'}: unsupported file type`);
        return ok;
      });
      const result = await ingestFilesIntoCategory(supported, target);
      return { errors: [...errors, ...result.errors] };
    },
  );

  ipcMain.handle(
    'chickadee:soundboard-list-library',
    (): { clips: SoundboardLibraryClip[]; categories: SoundboardCategory[] } => ({
      clips: manifest.slice(),
      categories: categories.slice(),
    }),
  );


  ipcMain.handle(
    'chickadee:soundboard-create-category',
    (_e, name: unknown): { ok: true; category: SoundboardCategory } | { ok: false; error: 'invalid-name' | 'too-many-categories' } => {
      const result = createCategory(categories, randomUUID(), name);
      if ('error' in result) return { ok: false, error: result.error };
      categories = result.categories;
      persistManifest();
      pushManifestChanged();
      return { ok: true, category: result.category };
    },
  );

  ipcMain.handle('chickadee:soundboard-rename-category', (_e, id: unknown, name: unknown): { ok: boolean } => {
    if (typeof id !== 'string') return { ok: false };
    const result = renameCategory(categories, id, name);
    if (!result) return { ok: false };
    categories = result;
    persistManifest();
    pushManifestChanged();
    return { ok: true };
  });

  ipcMain.handle('chickadee:soundboard-delete-category', (_e, id: unknown): void => {
    if (typeof id !== 'string') return;
    const result = deleteCategory(manifest, categories, id);
    manifest = result.clips;
    categories = result.categories;
    persistManifest();
    pushManifestChanged();
  });

  ipcMain.handle(
    'chickadee:soundboard-set-category-shared',
    (_e, id: unknown, shared: unknown): { ok: true } | { ok: false; error?: 'too-many-shared-categories' | 'too-many-active-clips' } => {
      if (typeof id !== 'string' || typeof shared !== 'boolean') return { ok: false };
      const result = setCategoryShared(manifest, categories, id, shared);
      if ('error' in result) return { ok: false, error: result.error };
      categories = result.categories;
      persistManifest();
      pushManifestChanged();
      return { ok: true };
    },
  );

  ipcMain.handle(
    'chickadee:soundboard-move-clip',
    (
      _e,
      hash: unknown,
      categoryId: unknown,
      beforeHash: unknown,
    ): { ok: true } | { ok: false; error?: 'too-many-active-clips' } => {
      const h = sanitizeSoundboardHash(hash);
      if (!h || typeof categoryId !== 'string') return { ok: false };
      if (typeof beforeHash !== 'string' && beforeHash !== null && beforeHash !== undefined) return { ok: false };
      const result = moveClipToCategory(manifest, categories, h, categoryId, beforeHash ?? null);
      if ('error' in result) return { ok: false, error: result.error };
      manifest = result.clips;
      persistManifest();
      pushManifestChanged();
      return { ok: true };
    },
  );

  // Category order decides which block of hotkey positions each shared category
  // occupies (see activeClips' ordering contract) — behaviour, not presentation.
  ipcMain.handle('chickadee:soundboard-reorder-category', (_e, id: unknown, beforeId: unknown): void => {
    if (typeof id !== 'string') return;
    if (typeof beforeId !== 'string' && beforeId !== null && beforeId !== undefined) return;
    categories = reorderCategory(categories, id, beforeId ?? null);
    persistManifest();
    pushManifestChanged();
  });

  ipcMain.handle('chickadee:soundboard-rename-clip', (_e, hash: unknown, name: unknown): { ok: boolean } => {
    const h = sanitizeSoundboardHash(hash);
    if (!h) return { ok: false };
    const result = renameClip(manifest, h, name);
    if (!result) return { ok: false };
    manifest = result;
    persistManifest();
    pushManifestChanged();
    return { ok: true };
  });

  // `icon: null` clears the clip's icon (the picker's "None" cell); any other
  // value must be an allowlisted name or the call is a no-op.
  ipcMain.handle('chickadee:soundboard-set-clip-icon', (_e, hash: unknown, icon: unknown): { ok: boolean } => {
    const h = sanitizeSoundboardHash(hash);
    if (!h) return { ok: false };
    const result = setClipIcon(manifest, h, icon);
    if (!result) return { ok: false };
    manifest = result;
    persistManifest();
    pushManifestChanged();
    return { ok: true };
  });

  // `color: null` or `''` clears the clip's custom accent color; any other
  // value must be a valid #rrggbb hex string.
  ipcMain.handle('chickadee:soundboard-set-clip-color', (_e, hash: unknown, color: unknown): { ok: boolean } => {
    const h = sanitizeSoundboardHash(hash);
    if (!h) return { ok: false };
    const result = setClipColor(manifest, h, color);
    if (!result) return { ok: false };
    manifest = result;
    persistManifest();
    pushManifestChanged();
    return { ok: true };
  });

  ipcMain.handle('chickadee:soundboard-remove-clip', async (_e, hash: unknown): Promise<void> => {
    const h = sanitizeSoundboardHash(hash);
    if (!h || !manifest.some((c) => c.hash === h)) return;
    manifest = manifest.filter((c) => c.hash !== h);
    persistManifest();
    await unlink(cachePath(h)).catch(() => {});
    pushManifestChanged();
  });

  // Content-addressed cache IO, shared by local ingest output and by P2P-synced
  // clips written through useSoundboardSync.

  /**
   * Index-aligned with the input — the contract every caller relies on. Every
   * call site is inherently a batch, so a per-hash channel meant up to ~84 IPC
   * round-trips for one question. `access` rather than `existsSync` because a
   * synchronous stat here blocks the main process and everything queued on it.
   */
  ipcMain.handle('chickadee:soundboard-cache-has-many', async (_e, hashes: unknown): Promise<boolean[]> => {
    if (!Array.isArray(hashes)) return [];
    // Bounded so a renderer bug can't open an unbounded number of file handles
    // in one tick — the same anti-nonsense habit as MAX_SOUNDBOARD_FETCH_HASHES.
    return Promise.all(
      hashes.slice(0, MAX_CACHE_PROBE_BATCH).map(async (hash) => {
        const h = sanitizeSoundboardHash(hash);
        if (!h) return false;
        try {
          await access(cachePath(h));
          return true;
        } catch {
          return false;
        }
      }),
    );
  });

  ipcMain.handle('chickadee:soundboard-cache-read', async (_e, hash: unknown): Promise<Uint8Array | null> => {
    const h = sanitizeSoundboardHash(hash);
    if (!h) return null;
    try {
      const bytes = await readFile(cachePath(h));
      // Touch: mtime IS the last-used timestamp sweepCache evicts peer clips
      // by, so every real use (playback decode, or serving the clip to another
      // peer) keeps it alive. Un-awaited and best-effort — a locked or
      // read-only file must never delay or fail the playback this read is for.
      const now = new Date();
      void utimes(cachePath(h), now, now).catch(() => {});
      return bytes;
    } catch {
      return null;
    }
  });

  // --- Storage readout + manual reclaim (Settings -> Soundboard) ---

  ipcMain.handle('chickadee:soundboard-storage-stats', (): Promise<SoundboardStorageStats> => storageStats());

  ipcMain.handle('chickadee:soundboard-clear-synced', async (): Promise<SoundboardStorageStats> => {
    const { synced } = partitionCache(await scanCacheDir(), manifestHashes());
    await unlinkAll(synced.map((e) => e.name));
    // The renderer's sync hook caches "already have this hash" in memory, so
    // without this it would never re-request what was just deleted (peer clips
    // would stay dim until an app restart). It clears those sets and re-plans.
    pushToRenderer('chickadee:soundboard-cache-cleared', null);
    return storageStats();
  });

  ipcMain.handle('chickadee:soundboard-cache-begin-write', (_e, hash: unknown): boolean => {
    const h = sanitizeSoundboardHash(hash);
    if (!h || cacheWrites.has(h) || existsSync(cachePath(h))) return false;
    const finalPath = cachePath(h);
    const partPath = `${finalPath}.part`;
    const entry: ActiveCacheWrite = { stream: createWriteStream(partPath), partPath, finalPath, failed: null };
    entry.stream.on('error', (err) => {
      entry.failed = err;
    });
    cacheWrites.set(h, entry);
    return true;
  });

  ipcMain.handle('chickadee:soundboard-cache-write-chunk', async (_e, hash: unknown, chunk: unknown): Promise<void> => {
    const entry = cacheWrites.get(clampString(hash, 64));
    if (!entry) throw new Error('unknown cache write');
    if (entry.failed) throw entry.failed;
    if (!(chunk instanceof Uint8Array)) throw new Error('invalid chunk');
    await new Promise<void>((resolve, reject) => {
      entry.stream.write(chunk, (err) => (err ? reject(err) : resolve()));
    });
  });

  ipcMain.handle('chickadee:soundboard-cache-end-write', async (_e, hash: unknown): Promise<void> => {
    const h = clampString(hash, 64);
    const entry = cacheWrites.get(h);
    if (!entry) throw new Error('unknown cache write');
    if (entry.failed) throw entry.failed;
    await new Promise<void>((resolve, reject) => {
      entry.stream.once('error', reject);
      entry.stream.end(() => resolve());
    });
    cacheWrites.delete(h);
    // Integrity check: the cache filename IS the claimed hash, so a corrupted
    // or spoofed P2P transfer must never be accepted under a false name.
    const bytes = await readFile(entry.partPath);
    const actualHash = await sha256Hex(bytes);
    if (actualHash !== h) {
      await unlink(entry.partPath).catch(() => {});
      throw new Error('soundboard clip hash mismatch');
    }
    await rename(entry.partPath, entry.finalPath);
    // The panel probes the cache once per advertised hash SET, which a
    // completed fetch doesn't change — without this its tiles stay dim at
    // "syncing..." until the peer roster moves or the panel remounts.
    pushToRenderer('chickadee:soundboard-cache-added', h);
    // A clip was just accepted into the synced bucket — the only path that
    // grows it, so it's the only one that needs to re-check the budget.
    scheduleSyncedBudgetCheck();
  });

  ipcMain.handle('chickadee:soundboard-cache-abort-write', async (_e, hash: unknown): Promise<void> => {
    const h = clampString(hash, 64);
    const entry = cacheWrites.get(h);
    if (!entry) return;
    cacheWrites.delete(h);
    await new Promise<void>((resolve) => {
      if (entry.stream.closed) return resolve();
      entry.stream.once('close', () => resolve());
      entry.stream.destroy();
    });
    await unlink(entry.partPath).catch(() => {});
  });

  app.on('will-quit', () => {
    if (budgetTimer) {
      clearTimeout(budgetTimer);
      budgetTimer = null;
    }
    for (const entry of cacheWrites.values()) {
      entry.stream.destroy();
      void unlink(entry.partPath).catch(() => {});
    }
    cacheWrites.clear();
  });
}
