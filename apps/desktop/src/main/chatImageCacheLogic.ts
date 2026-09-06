import { CHAT_IMAGE_EXTS, sanitizeContentHash } from '@chickadee/shared';
import type { CacheFileEntry } from './soundboardLibraryLogic';

/**
 * Retention planning for the content-addressed chat image cache. Electron-free
 * so it stays unit-testable, and deliberately NOT built on
 * soundboardLibraryLogic's planners: those all pivot on a manifest set that
 * splits own-from-synced, where this cache has ONE population with one lifetime
 * and two extensions. Parameterizing that module over an extension set, three
 * constants and an optional partition — to serve a domain whose whole point is
 * having no partition — would cost more than mirroring its shape here.
 *
 * The consequence of one population is user-visible and stated in Settings:
 * images YOU sent age out too. There is no server copy anywhere in this app, so
 * pretending otherwise would be the dishonest option.
 */

const CACHE_EXTS = Object.values(CHAT_IMAGE_EXTS);
const TEMP_PREFIX = '.tmp-';
const PART_SUFFIX = '.part';

export const CHAT_IMAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 8 peers x MAX_CHAT_IMAGE_FETCHES_PER_PEER x MAX_CHAT_IMAGE_BYTES — the per-peer session budget and this are one bound, stated twice. */
export const MAX_CHAT_IMAGE_CACHE_BYTES = 512 * 1024 * 1024;

/** The content hash a cache filename encodes, or null if it isn't a well-formed `<sha256>.<ext>`. */
export function cacheFileHash(name: string): string | null {
  const ext = CACHE_EXTS.find((candidate) => name.endsWith(candidate));
  if (!ext) return null;
  return sanitizeContentHash(name.slice(0, -ext.length));
}

/** Both the happy path and `will-quit` clean up their own, so anything still here at startup is crash/kill debris. */
export function isCacheDebris(name: string): boolean {
  return name.startsWith(TEMP_PREFIX) || name.endsWith(PART_SUFFIX);
}

/** mtime is the last-used timestamp, so the coldest go first and anything still on screen survives. */
export function planImageEviction(
  images: readonly CacheFileEntry[],
  maxBytes: number = MAX_CHAT_IMAGE_CACHE_BYTES,
): CacheFileEntry[] {
  let total = images.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  if (total <= maxBytes) return [];
  const byAge = [...images].sort((a, b) => a.mtimeMs - b.mtimeMs);
  const evict: CacheFileEntry[] = [];
  for (const entry of byAge) {
    if (total <= maxBytes) break;
    evict.push(entry);
    total -= entry.sizeBytes;
  }
  return evict;
}

/**
 * Debris, then images past the TTL, then — if still over the byte budget — the
 * coldest survivors. Both passes are needed: they catch a slow tail of stale
 * images and a fast flood of fresh ones respectively. Anything unrecognizable
 * that ISN'T our own debris is left strictly alone: a stray file in the user's
 * userData is not ours to delete.
 */
export function planImageCacheSweep(
  entries: readonly CacheFileEntry[],
  now: number,
  ttlMs: number = CHAT_IMAGE_TTL_MS,
  maxBytes: number = MAX_CHAT_IMAGE_CACHE_BYTES,
): { unlink: string[] } {
  const images: CacheFileEntry[] = [];
  const debris: CacheFileEntry[] = [];
  for (const entry of entries) {
    if (cacheFileHash(entry.name) !== null) images.push(entry);
    else if (isCacheDebris(entry.name)) debris.push(entry);
  }
  const stale = images.filter((entry) => now - entry.mtimeMs > ttlMs);
  // Size-cap the survivors only, so an image isn't counted for eviction twice.
  const staleNames = new Set(stale.map((entry) => entry.name));
  const overflow = planImageEviction(
    images.filter((entry) => !staleNames.has(entry.name)),
    maxBytes,
  );
  return { unlink: [...debris, ...stale, ...overflow].map((entry) => entry.name) };
}
