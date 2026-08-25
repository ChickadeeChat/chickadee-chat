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
 * Local soundboard asset management: a content-addressed cache of transcoded
 * clips (shared by local ingest AND P2P-synced clips — see
 * useSoundboardSync), and the manifest of "my own" clips persisted alongside
 * it. Ingest transcodes straight from a user-picked file's own path (same
 * pattern as main/customSfx.ts) — no intermediate folder. All
 * filesystem/process work lives here; the sandboxed renderer only ever sees
 * opaque hashes and clip metadata over IPC, mirroring main/fileTransfer.ts's
 * split. Pure decision logic (extension allowlist, name derivation, manifest
 * dedup) lives in soundboardLibraryLogic.ts so it's testable without an
 * Electron runtime.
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
    // An old bare-array (pre-category) manifest fails this shape guard and
    // loads empty (still seeded with Uncategorized below) — the intended
    // drop-on-load behavior, no migration.
    if (!p || typeof p !== 'object' || Array.isArray(p) || !Array.isArray(p.clips) || !Array.isArray(p.categories)) {
      manifest = [];
      categories = ensureUncategorizedCategory([]);
      return;
    }
    // normalizeManifestEntry/normalizeCategoryEntry drop entries that don't
    // match the current schema; ensureUncategorizedCategory guarantees the
    // permanent default category exists before reconcileOrphanCategories
    // resets any clip's categoryId left dangling by a dropped category.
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
    // Atomic (write-temp + rename): loadManifest() resets to an empty library on
    // any parse failure, so a torn write would orphan every cached clip, not
    // just lose this change.
    atomicWriteFileSync(manifestPath(), JSON.stringify(file));
  } catch {
    // Best-effort — a failed write only means the library doesn't survive this
    // particular change; the in-memory list (and the live UI) is unaffected.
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
  // Bundles both arrays atomically so the renderer's clips/categories state
  // is never one tick out of sync — active-clip/shared-category math reads
  // both together.
  pushToRenderer('chickadee:soundboard-manifest-changed', { clips: manifest.slice(), categories: categories.slice() });
}

/**
 * Transcode a user-picked file straight from its own path (no copy step —
 * same pattern as main/customSfx.ts) into the content-addressed cache.
 */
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

/**
 * A caller (a specific category's own "Add Sound" button, or a file dropped
 * directly onto a category) may name any existing category; an
 * invalid/stale id (e.g. deleted mid-picker) falls back to the permanent
 * Uncategorized default rather than erroring.
 */
function resolveTargetCategory(categoryId: unknown): { id: string; name: string } {
  const id = typeof categoryId === 'string' && categories.some((c) => c.id === categoryId) ? categoryId : UNCATEGORIZED_CATEGORY_ID;
  return { id, name: categories.find((c) => c.id === id)?.name ?? 'Uncategorized' };
}

/**
 * Ingest each of `filePaths` into `target` — shared by the dialog-based
 * "Add Sound" button and a direct OS file drop onto a category, so both
 * entry points get identical cap/dedupe/error handling. Sequential: ffmpeg is
 * a real child-process spawn, and a large multi-select/drop shouldn't fan
 * out unbounded concurrent transcodes. Each file is independent — one
 * failure doesn't abort the rest.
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
    // Re-adding already-known content is a dedupe no-op regardless of
    // target category (addManifestClip below), so only a genuinely NEW
    // hash needs the active-clip cap check — otherwise a harmless re-add
    // could wrongly report "category full".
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
      // Dedupe hit: same audio already in the library under some category.
      // Reported rather than dropped silently — otherwise the pick just appears
      // to do nothing, with no clue as to why.
      errors.push(`${outcome.name}: already in your library.`);
    }
  }
  if (changed) {
    persistManifest();
    pushManifestChanged();
  }
  return { errors };
}

// --- Cache directory maintenance ---
//
// Peer-synced clips deliberately have no manifest entry (they aren't the
// user's own sounds), which historically meant nothing could ever delete them:
// removeClip only unlinks manifest-backed hashes. The scan + sweep below is
// what bounds them, using each file's mtime as its last-used timestamp rather
// than a second persisted index that could drift out of sync with the bytes.

function manifestHashes(): Set<string> {
  return new Set(manifest.map((c) => c.hash));
}

/** Upper bound on one `cache-has-many` probe. Comfortably above any real call (a full room advertises ~84 clips). */
const MAX_CACHE_PROBE_BATCH = 256;

/** List the cache directory with the stat info the sweep/stats decisions need. Unreadable directory or entry reads as absent, never throws. */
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
  // Best-effort per file: a Windows sharing violation (something still has the
  // handle open) should skip that one file, not abort the rest of the sweep.
  await Promise.all(names.map((name) => unlink(join(cacheDir(), name)).catch(() => {})));
}

/**
 * One-shot startup reconciliation: drop crash-orphaned temp/partial files,
 * evict peer-synced clips past SYNCED_CLIP_TTL_MS, and drop manifest entries
 * whose cache file is gone (they'd otherwise stay listed forever and silently
 * no-op on play). Fire-and-forget from configureSoundboard — nothing else
 * waits on it, and a slow directory scan must never delay window creation.
 */
async function sweepCache(): Promise<void> {
  // Snapshot the manifest BEFORE the scan, not after: a clip ingested while
  // the scan is in flight has no entry in `entries` yet, so planning against
  // the newer manifest would report it as missing-on-disk and delete the row
  // out from under a successful add. Excluded from the snapshot it's simply
  // classified as synced instead, and a just-written file is far inside the
  // TTL, so neither branch touches it.
  const hashes = manifestHashes();
  const entries = await scanCacheDir();
  const plan = planCacheSweep(entries, hashes, Date.now());
  await unlinkAll(plan.unlink);
  if (plan.missingOwnHashes.length > 0) {
    const missing = new Set(plan.missingOwnHashes);
    manifest = manifest.filter((c) => !missing.has(c.hash));
    persistManifest();
    // Safe whether or not the window exists yet: pushManifestChanged no-ops
    // before it does, and the renderer's own listLibrary() on mount reads the
    // already-reconciled manifest in that ordering.
    pushManifestChanged();
  }
}

/**
 * Keep the peer-synced bucket under MAX_SYNCED_CACHE_BYTES *during* a session,
 * not just at next launch. sweepCache only runs at startup, so without this a
 * peer flooding fresh clips would grow the cache unbounded until the app
 * restarts. Reuses planSyncedEviction — one eviction policy, two callers.
 *
 * Debounced and single-flight: it runs after each accepted clip, which arrive
 * in bursts, and a directory scan per clip would be wasteful. Errors are
 * swallowed for the same reason unlinkAll is best-effort — a locked file must
 * never surface as a failed transfer.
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

  // --- Own-library management ---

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

  // --- Category management ---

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

  // Category order decides which block of hotkey positions each shared
  // category occupies (see activeClips' ordering contract), so this is
  // behaviour, not just presentation.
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

  // --- Content-addressed cache IO (shared by local ingest output above and
  // P2P-synced clips written by useSoundboardSync) ---

  /**
   * Batched presence probe, index-aligned with the input — the contract every
   * caller relies on. Every call site is inherently a batch (the popover probes
   * every advertised peer clip; both sync paths probe a whole request), so a
   * per-hash channel meant up to ~84 IPC round-trips for one question.
   * `access` rather than `existsSync` because a synchronous stat here blocks
   * the main process, and so every other IPC, window event and timer with it.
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
