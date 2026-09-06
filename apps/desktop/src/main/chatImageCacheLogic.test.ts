import { describe, expect, it } from 'vitest';
import {
  CHAT_IMAGE_TTL_MS,
  MAX_CHAT_IMAGE_CACHE_BYTES,
  cacheFileHash,
  isCacheDebris,
  planImageCacheSweep,
  planImageEviction,
} from './chatImageCacheLogic';
import type { CacheFileEntry } from './soundboardLibraryLogic';

const HASH = 'a'.repeat(64);
const entry = (name: string, sizeBytes: number, mtimeMs: number): CacheFileEntry => ({ name, sizeBytes, mtimeMs });

describe('cacheFileHash', () => {
  it('reads the hash out of both allowed extensions', () => {
    expect(cacheFileHash(`${HASH}.webp`)).toBe(HASH);
    expect(cacheFileHash(`${HASH}.gif`)).toBe(HASH);
  });

  it('rejects anything that is not a well-formed hash + known extension', () => {
    expect(cacheFileHash(`${HASH}.mp3`)).toBeNull();
    expect(cacheFileHash(`${HASH}.png`)).toBeNull();
    expect(cacheFileHash(HASH)).toBeNull();
    expect(cacheFileHash(`${HASH.slice(0, 63)}.webp`)).toBeNull();
    expect(cacheFileHash(`${HASH.toUpperCase()}.webp`)).toBeNull();
    expect(cacheFileHash(`${HASH}.webp.part`)).toBeNull();
    expect(cacheFileHash('.tmp-1234.webp')).toBeNull();
  });

  it('never lets a traversal sequence out of a filename', () => {
    expect(cacheFileHash('../../etc/passwd.webp')).toBeNull();
    expect(cacheFileHash('..webp')).toBeNull();
  });
});

describe('isCacheDebris', () => {
  it('recognizes our own crash leftovers only', () => {
    expect(isCacheDebris('.tmp-abc')).toBe(true);
    expect(isCacheDebris(`${HASH}.webp.part`)).toBe(true);
    expect(isCacheDebris(`${HASH}.webp`)).toBe(false);
    expect(isCacheDebris('notes.txt')).toBe(false);
  });
});

describe('planImageEviction', () => {
  it('plans nothing when the cache already fits', () => {
    expect(planImageEviction([entry('a.webp', 10, 1), entry('b.webp', 10, 2)], 100)).toEqual([]);
  });

  it('evicts coldest-first until it fits', () => {
    const plan = planImageEviction(
      [entry('warm.webp', 30, 300), entry('cold.webp', 30, 100), entry('mid.webp', 30, 200)],
      50,
    );
    expect(plan.map((e) => e.name)).toEqual(['cold.webp', 'mid.webp']);
  });

  it('does not mutate the caller array', () => {
    const images = [entry('b.webp', 30, 300), entry('a.webp', 30, 100)];
    planImageEviction(images, 10);
    expect(images.map((e) => e.name)).toEqual(['b.webp', 'a.webp']);
  });

  it('defaults to the cache byte budget', () => {
    expect(planImageEviction([entry(`${HASH}.webp`, MAX_CHAT_IMAGE_CACHE_BYTES + 1, 1)])).toHaveLength(1);
  });
});

describe('planImageCacheSweep', () => {
  const now = 1_000_000_000_000;

  it('always removes debris', () => {
    const plan = planImageCacheSweep([entry('.tmp-x', 1, now), entry(`${HASH}.webp.part`, 1, now)], now);
    expect(plan.unlink.sort()).toEqual(['.tmp-x', `${HASH}.webp.part`]);
  });

  it('removes images past the TTL and keeps fresh ones', () => {
    const stale = entry(`${'b'.repeat(64)}.webp`, 1, now - CHAT_IMAGE_TTL_MS - 1);
    const fresh = entry(`${'c'.repeat(64)}.gif`, 1, now - 1000);
    expect(planImageCacheSweep([stale, fresh], now).unlink).toEqual([stale.name]);
  });

  it('leaves foreign files strictly alone', () => {
    expect(planImageCacheSweep([entry('user-notes.txt', 1, 0)], now).unlink).toEqual([]);
  });

  it('does not count an over-TTL image twice when also over budget', () => {
    const stale = entry(`${'b'.repeat(64)}.webp`, 60, now - CHAT_IMAGE_TTL_MS - 1);
    const fresh = entry(`${'c'.repeat(64)}.webp`, 60, now);
    const plan = planImageCacheSweep([stale, fresh], now, CHAT_IMAGE_TTL_MS, 100);
    // The stale one already freed enough; the fresh survivor fits under 100.
    expect(plan.unlink).toEqual([stale.name]);
  });

  it('falls through to coldest-first eviction when everything is fresh but over budget', () => {
    const cold = entry(`${'b'.repeat(64)}.webp`, 60, now - 5000);
    const warm = entry(`${'c'.repeat(64)}.webp`, 60, now);
    expect(planImageCacheSweep([cold, warm], now, CHAT_IMAGE_TTL_MS, 100).unlink).toEqual([cold.name]);
  });

  it('plans nothing for an empty directory', () => {
    expect(planImageCacheSweep([], now).unlink).toEqual([]);
  });
});
