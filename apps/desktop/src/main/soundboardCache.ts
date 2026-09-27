import { existsSync, mkdirSync } from 'node:fs';
import { access, readdir, readFile, rename, stat, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { sanitizeContentHash, type SoundboardStorageStats } from '@chickadee/shared';
import { createPartSink } from './partSink';
import { sha256Hex } from './soundboardHash';
import { CACHE_EXT, MAX_SYNCED_CACHE_BYTES, SYNCED_CLIP_TTL_MS } from './soundboardLibraryLogic';
import { partitionCache, planCacheSweep, planEviction, type CacheFileEntry } from './contentCacheLogic';

/**
 * The content-addressed clip cache on disk, shared by local ingest output and
 * P2P-synced clips. Knows nothing about the manifest beyond the set of hashes
 * the owner claims — supplied by the store through configureSoundboardCache, so
 * this module never reaches back into it.
 */

let ownHashes: () => Set<string> = () => new Set();
const EXTS = [CACHE_EXT];

export function cacheDir(): string {
  return join(app.getPath('userData'), 'soundboard-cache');
}

export function cachePath(hash: string): string {
  return join(cacheDir(), `${hash}${CACHE_EXT}`);
}

export function configureSoundboardCache(getOwnHashes: () => Set<string>): void {
  ownHashes = getOwnHashes;
  mkdirSync(cacheDir(), { recursive: true });
}

// Bounded so a renderer bug can't open an unbounded number of file handles in
// one tick — the same anti-nonsense habit as MAX_SOUNDBOARD_FETCH_HASHES.
export const MAX_CACHE_PROBE_BATCH = 256;

async function scanCacheDir(): Promise<CacheFileEntry[]> {
  let names: string[];
  try {
    names = await readdir(cacheDir());
  } catch {
    return [];
  }
  const entries: CacheFileEntry[] = [];
  await Promise.all(
    names.map(async (name) => {
      try {
        const info = await stat(join(cacheDir(), name));
        if (info.isFile()) entries.push({ name, sizeBytes: info.size, mtimeMs: info.mtimeMs });
      } catch {
        /* vanished mid-scan */
      }
    }),
  );
  return entries;
}

async function unlinkAll(names: readonly string[]): Promise<void> {
  await Promise.all(names.map((name) => unlink(join(cacheDir(), name)).catch(() => {})));
}

/**
 * Startup reconciliation. Returns the hashes the manifest claims but the cache
 * no longer has, so the caller can repair those rows — this module deliberately
 * does not write the manifest itself.
 */
export async function sweepCache(): Promise<string[]> {
  // BEFORE the scan, not after: a clip ingested while the scan is in flight has
  // no entry in `entries` yet, so planning against the newer manifest would
  // report it missing-on-disk and delete the row out from under a successful
  // add. Excluded, it is classified as synced and is far inside the TTL.
  const hashes = ownHashes();
  const entries = await scanCacheDir();
  const plan = planCacheSweep(entries, EXTS, hashes, Date.now(), { ttlMs: SYNCED_CLIP_TTL_MS, maxBytes: MAX_SYNCED_CACHE_BYTES });
  await unlinkAll(plan.unlink);
  return plan.missingKept;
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
    const { evictable } = partitionCache(await scanCacheDir(), EXTS, ownHashes());
    await unlinkAll(planEviction(evictable, MAX_SYNCED_CACHE_BYTES).map((e) => e.name));
  } catch {
    /* best effort */
  } finally {
    budgetRunning = false;
  }
}

export function scheduleSyncedBudgetCheck(): void {
  if (budgetTimer) clearTimeout(budgetTimer);
  budgetTimer = setTimeout(() => {
    budgetTimer = null;
    void enforceSyncedBudget();
  }, 2_000);
}

export async function storageStats(): Promise<SoundboardStorageStats> {
  const { kept, evictable } = partitionCache(await scanCacheDir(), EXTS, ownHashes());
  const sum = (entries: CacheFileEntry[]): number => entries.reduce((total, e) => total + e.sizeBytes, 0);
  return { ownBytes: sum(kept), syncedBytes: sum(evictable), syncedCount: evictable.length };
}

/** Deletes every peer-synced clip; own clips are untouched. */
export async function clearSyncedCache(): Promise<void> {
  const { evictable } = partitionCache(await scanCacheDir(), EXTS, ownHashes());
  await unlinkAll(evictable.map((e) => e.name));
}

export async function removeCachedClip(hash: string): Promise<void> {
  await unlink(cachePath(hash)).catch(() => {});
}

/**
 * Index-aligned with the input — the contract every caller relies on. Every call
 * site is inherently a batch, so a per-hash channel meant up to ~84 IPC
 * round-trips for one question. `access` rather than `existsSync` because a
 * synchronous stat here blocks the main process and everything queued on it.
 */
export async function cacheHasMany(hashes: unknown): Promise<boolean[]> {
  if (!Array.isArray(hashes)) return [];
  return Promise.all(
    hashes.slice(0, MAX_CACHE_PROBE_BATCH).map(async (hash) => {
      const h = sanitizeContentHash(hash);
      if (!h) return false;
      try {
        await access(cachePath(h));
        return true;
      } catch {
        return false;
      }
    }),
  );
}

export async function readCachedClip(hash: string): Promise<Uint8Array | null> {
  try {
    const bytes = await readFile(cachePath(hash));
    // Touch: mtime IS the last-used timestamp sweepCache evicts peer clips by,
    // so every real use (playback decode, or serving the clip to another peer)
    // keeps it alive. Un-awaited and best-effort — a locked or read-only file
    // must never delay or fail the playback this read is for.
    const now = new Date();
    void utimes(cachePath(hash), now, now).catch(() => {});
    return bytes;
  } catch {
    return null;
  }
}

// Integrity check: the cache filename IS the claimed hash, so a corrupted or
// spoofed P2P transfer must never be accepted under a false name.
const writes = createPartSink(async (hash, partPath, finalPath) => {
  if ((await sha256Hex(await readFile(partPath))) !== hash) throw new Error('soundboard clip hash mismatch');
  await rename(partPath, finalPath);
});

export function beginCacheWrite(hash: unknown): boolean {
  const h = sanitizeContentHash(hash);
  return !!h && !existsSync(cachePath(h)) && writes.open(h, cachePath(h));
}

export const writeCacheChunk = writes.write;
export const abortCacheWrite = writes.abort;

/** Resolves with the accepted hash, so the caller can notify the renderer. */
export async function endCacheWrite(hash: unknown): Promise<string> {
  await writes.end(hash);
  // A clip was just accepted into the synced bucket — the only path that grows
  // it, so it's the only one that needs to re-check the budget.
  scheduleSyncedBudgetCheck();
  return hash as string;
}

/** Drops in-flight writes and their .part files; called on will-quit. */
export function destroyCacheWrites(): void {
  if (budgetTimer) {
    clearTimeout(budgetTimer);
    budgetTimer = null;
  }
  writes.destroy();
}
