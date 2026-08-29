import { createWriteStream, existsSync, mkdirSync, type WriteStream } from 'node:fs';
import { access, readdir, readFile, rename, stat, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { clampString, sanitizeSoundboardHash, type SoundboardStorageStats } from '@chickadee/shared';
import { sha256Hex } from './soundboardHash';
import {
  CACHE_EXT,
  partitionCache,
  planCacheSweep,
  planSyncedEviction,
  type CacheFileEntry,
} from './soundboardLibraryLogic';

/**
 * The content-addressed clip cache on disk, shared by local ingest output and
 * P2P-synced clips. Knows nothing about the manifest beyond the set of hashes
 * the owner claims — supplied by the store through configureSoundboardCache, so
 * this module never reaches back into it.
 */

let ownHashes: () => Set<string> = () => new Set();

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
 * no longer has, so the caller can drop those rows — this module deliberately
 * does not write the manifest itself.
 */
export async function sweepCache(): Promise<string[]> {
  // BEFORE the scan, not after: a clip ingested while the scan is in flight has
  // no entry in `entries` yet, so planning against the newer manifest would
  // report it missing-on-disk and delete the row out from under a successful
  // add. Excluded, it is classified as synced and is far inside the TTL.
  const hashes = ownHashes();
  const entries = await scanCacheDir();
  const plan = planCacheSweep(entries, hashes, Date.now());
  await unlinkAll(plan.unlink);
  return plan.missingOwnHashes;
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
    const { synced } = partitionCache(await scanCacheDir(), ownHashes());
    await unlinkAll(planSyncedEviction(synced).map((e) => e.name));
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
  const { own, synced } = partitionCache(await scanCacheDir(), ownHashes());
  const sum = (entries: CacheFileEntry[]): number => entries.reduce((total, e) => total + e.sizeBytes, 0);
  return { ownBytes: sum(own), syncedBytes: sum(synced), syncedCount: synced.length };
}

/** Deletes every peer-synced clip; own clips are untouched. */
export async function clearSyncedCache(): Promise<void> {
  const { synced } = partitionCache(await scanCacheDir(), ownHashes());
  await unlinkAll(synced.map((e) => e.name));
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

interface ActiveCacheWrite {
  stream: WriteStream;
  partPath: string;
  finalPath: string;
  failed: Error | null;
}

const cacheWrites = new Map<string, ActiveCacheWrite>();

export function beginCacheWrite(hash: unknown): boolean {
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
}

export async function writeCacheChunk(hash: unknown, chunk: unknown): Promise<void> {
  const entry = cacheWrites.get(clampString(hash, 64));
  if (!entry) throw new Error('unknown cache write');
  if (entry.failed) throw entry.failed;
  if (!(chunk instanceof Uint8Array)) throw new Error('invalid chunk');
  await new Promise<void>((resolve, reject) => {
    entry.stream.write(chunk, (err) => (err ? reject(err) : resolve()));
  });
}

/** Resolves with the accepted hash, so the caller can notify the renderer. */
export async function endCacheWrite(hash: unknown): Promise<string> {
  const h = clampString(hash, 64);
  const entry = cacheWrites.get(h);
  if (!entry) throw new Error('unknown cache write');
  if (entry.failed) throw entry.failed;
  await new Promise<void>((resolve, reject) => {
    entry.stream.once('error', reject);
    entry.stream.end(() => resolve());
  });
  cacheWrites.delete(h);
  // Integrity check: the cache filename IS the claimed hash, so a corrupted or
  // spoofed P2P transfer must never be accepted under a false name.
  const bytes = await readFile(entry.partPath);
  const actualHash = await sha256Hex(bytes);
  if (actualHash !== h) {
    await unlink(entry.partPath).catch(() => {});
    throw new Error('soundboard clip hash mismatch');
  }
  await rename(entry.partPath, entry.finalPath);
  // A clip was just accepted into the synced bucket — the only path that grows
  // it, so it's the only one that needs to re-check the budget.
  scheduleSyncedBudgetCheck();
  return h;
}

export async function abortCacheWrite(hash: unknown): Promise<void> {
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
}

/** Drops in-flight writes and their .part files; called on will-quit. */
export function destroyCacheWrites(): void {
  if (budgetTimer) {
    clearTimeout(budgetTimer);
    budgetTimer = null;
  }
  for (const entry of cacheWrites.values()) {
    entry.stream.destroy();
    void unlink(entry.partPath).catch(() => {});
  }
  cacheWrites.clear();
}
