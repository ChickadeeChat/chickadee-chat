import { sanitizeContentHash } from '@chickadee/shared';

/**
 * Retention planning for a content-addressed cache of `<sha256><ext>` files.
 * A file's mtime IS its last-used time (every read touches it), so nothing
 * needs a second index that could drift from the bytes. A cache names the
 * hashes it keeps (the clip cache keeps what the manifest references, the
 * image cache nothing); every other cached file is evicted by age and by a
 * byte cap. Electron-free so it stays unit-testable.
 */

const TEMP_PREFIX = '.tmp-';
const PART_SUFFIX = '.part';

export interface CacheFileEntry {
  name: string;
  mtimeMs: number;
  sizeBytes: number;
}

export interface CachePolicy {
  /** An evictable file unused this long goes at the next startup. */
  ttlMs: number;
  /** Evictable bytes past this go, coldest first. */
  maxBytes: number;
}

/** The content hash a cache filename encodes, or null if it isn't a well-formed `<sha256><ext>` for one of `exts`. */
export function cacheFileHash(name: string, exts: readonly string[]): string | null {
  const ext = exts.find((candidate) => name.endsWith(candidate));
  return ext ? sanitizeContentHash(name.slice(0, -ext.length)) : null;
}

/** Both the happy path and `will-quit` clean up their own, so anything still here at startup is crash/kill debris. */
export function isCacheDebris(name: string): boolean {
  return name.startsWith(TEMP_PREFIX) || name.endsWith(PART_SUFFIX);
}

export interface CachePartition {
  /** Files backing a kept hash: never evicted. */
  kept: CacheFileEntry[];
  /** Kept hashes with NO backing file (a vanished or never-written clip), for `reconcileMissingFiles`. */
  missingKept: string[];
  /** Every other cached file. */
  evictable: CacheFileEntry[];
  /** Crash-orphaned temp and partial files. */
  debris: CacheFileEntry[];
}

/**
 * The single place a cache filename is interpreted, shared by the startup
 * sweep, the budget, the storage readout and Clear, so they cannot disagree
 * about what is kept. Anything unrecognizable that ISN'T our own debris is
 * left strictly alone: a stray file in the user's userData is not ours to delete.
 * `'all'` keeps every cached file, for an owner that cannot say which are its own.
 */
export function partitionCache(
  entries: readonly CacheFileEntry[],
  exts: readonly string[],
  keep: ReadonlySet<string> | 'all',
): CachePartition {
  const kept: CacheFileEntry[] = [];
  const evictable: CacheFileEntry[] = [];
  const debris: CacheFileEntry[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const hash = cacheFileHash(entry.name, exts);
    if (hash === null) {
      if (isCacheDebris(entry.name)) debris.push(entry);
    } else if (keep === 'all' || keep.has(hash)) {
      kept.push(entry);
      seen.add(hash);
    } else {
      evictable.push(entry);
    }
  }

  return { kept, missingKept: keep === 'all' ? [] : [...keep].filter((hash) => !seen.has(hash)), evictable, debris };
}

/** Coldest first, since mtime is the last-used time: anything in active use survives. */
export function planEviction(entries: readonly CacheFileEntry[], maxBytes: number): CacheFileEntry[] {
  let total = entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  if (total <= maxBytes) return [];
  const byAge = [...entries].sort((a, b) => a.mtimeMs - b.mtimeMs);
  const evict: CacheFileEntry[] = [];
  for (const entry of byAge) {
    if (total <= maxBytes) break;
    evict.push(entry);
    total -= entry.sizeBytes;
  }
  return evict;
}

export interface CacheSweepPlan {
  /** Filenames to unlink. */
  unlink: string[];
  missingKept: string[];
}

/**
 * Debris, then evictable files past the TTL, then, if STILL over the byte
 * cap, the coldest survivors. Both passes are needed: they catch a slow tail
 * of stale files and a fast flood of fresh ones respectively. Kept files are
 * exempt from both, however old or large.
 */
export function planCacheSweep(
  entries: readonly CacheFileEntry[],
  exts: readonly string[],
  keep: ReadonlySet<string> | 'all',
  now: number,
  { ttlMs, maxBytes }: CachePolicy,
): CacheSweepPlan {
  const { missingKept, evictable, debris } = partitionCache(entries, exts, keep);
  const stale = evictable.filter((entry) => now - entry.mtimeMs > ttlMs);
  // Size-cap the survivors only, so a file isn't counted for eviction twice.
  const staleNames = new Set(stale.map((entry) => entry.name));
  const overflow = planEviction(
    evictable.filter((entry) => !staleNames.has(entry.name)),
    maxBytes,
  );
  return { unlink: [...debris, ...stale, ...overflow].map((entry) => entry.name), missingKept };
}
