import { describe, expect, it } from 'vitest';
import {
  cacheFileHash,
  isCacheDebris,
  partitionCache,
  planCacheSweep,
  planEviction,
  type CacheFileEntry,
  type CachePolicy,
} from './contentCacheLogic';

const NOW = 1_700_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const POLICY: CachePolicy = { ttlMs: 30 * DAY_MS, maxBytes: 256 * 1024 * 1024 };
const CLIPS = ['.mp3'];
const IMAGES = ['.webp', '.gif'];
const NONE = new Set<string>();

/** A syntactically valid lowercase sha256 digest: filenames are parsed with the real hash validator, not a loose split. */
const hex = (seed: string): string => seed.repeat(64).slice(0, 64);

const OWN = hex('a');
const SYNCED = hex('b');
const STALE = hex('c');

const entry = (name: string, ageMs = 0, sizeBytes = 88_000): CacheFileEntry => ({
  name,
  mtimeMs: NOW - ageMs,
  sizeBytes,
});

describe('cacheFileHash', () => {
  it('extracts the hash from a well-formed name in any of the cache extensions', () => {
    expect(cacheFileHash(`${OWN}.mp3`, CLIPS)).toBe(OWN);
    expect(cacheFileHash(`${OWN}.webp`, IMAGES)).toBe(OWN);
    expect(cacheFileHash(`${OWN}.gif`, IMAGES)).toBe(OWN);
  });

  it("rejects anything that is not a <sha256> in one of the cache's extensions", () => {
    expect(cacheFileHash(`${OWN}.webp`, CLIPS)).toBeNull();
    expect(cacheFileHash(`${OWN}.mp3`, IMAGES)).toBeNull();
    expect(cacheFileHash(`${OWN}.png`, IMAGES)).toBeNull();
    expect(cacheFileHash(OWN, IMAGES)).toBeNull();
    expect(cacheFileHash(`${OWN}.part`, CLIPS)).toBeNull();
    expect(cacheFileHash(`${OWN}.mp3.part`, CLIPS)).toBeNull();
    expect(cacheFileHash('.tmp-9f1c-4b2a.mp3', CLIPS)).toBeNull();
    expect(cacheFileHash('notes.txt', CLIPS)).toBeNull();
    expect(cacheFileHash('.mp3', CLIPS)).toBeNull();
  });

  it('rejects a hash that is the wrong length or not lowercase hex', () => {
    expect(cacheFileHash('abc123.mp3', CLIPS)).toBeNull();
    expect(cacheFileHash(`${OWN.slice(0, 63)}.webp`, IMAGES)).toBeNull();
    expect(cacheFileHash(`${OWN.toUpperCase()}.mp3`, CLIPS)).toBeNull();
    expect(cacheFileHash(`${'g'.repeat(64)}.mp3`, CLIPS)).toBeNull();
  });

  it('never lets a traversal sequence out of a filename', () => {
    expect(cacheFileHash('../../etc/passwd.webp', IMAGES)).toBeNull();
    expect(cacheFileHash('..webp', IMAGES)).toBeNull();
  });
});

describe('isCacheDebris', () => {
  it('recognizes an ingest temp file and a receive partial', () => {
    expect(isCacheDebris('.tmp-9f1c-4b2a.mp3')).toBe(true);
    expect(isCacheDebris('.tmp-abc')).toBe(true);
    expect(isCacheDebris(`${SYNCED}.mp3.part`)).toBe(true);
    expect(isCacheDebris(`${SYNCED}.webp.part`)).toBe(true);
  });

  it('does not treat a real cached file or a foreign file as debris', () => {
    expect(isCacheDebris(`${OWN}.mp3`)).toBe(false);
    expect(isCacheDebris(`${OWN}.webp`)).toBe(false);
    expect(isCacheDebris('notes.txt')).toBe(false);
  });
});

describe('partitionCache', () => {
  it('splits files by whether the cache keeps their hash', () => {
    const entries = [entry(`${OWN}.mp3`), entry(`${SYNCED}.mp3`), entry('.tmp-abc.mp3')];
    const result = partitionCache(entries, CLIPS, new Set([OWN]));
    expect(result.kept.map((e) => e.name)).toEqual([`${OWN}.mp3`]);
    expect(result.evictable.map((e) => e.name)).toEqual([`${SYNCED}.mp3`]);
    expect(result.debris.map((e) => e.name)).toEqual(['.tmp-abc.mp3']);
    expect(result.missingKept).toEqual([]);
  });

  it('with nothing kept, every cached file is evictable', () => {
    const result = partitionCache([entry(`${OWN}.webp`), entry(`${SYNCED}.gif`)], IMAGES, NONE);
    expect(result.evictable.map((e) => e.name)).toEqual([`${OWN}.webp`, `${SYNCED}.gif`]);
    expect(result.kept).toEqual([]);
  });

  it('reports kept hashes with no backing file', () => {
    const result = partitionCache([entry(`${OWN}.mp3`)], CLIPS, new Set([OWN, STALE]));
    expect(result.missingKept).toEqual([STALE]);
  });

  it("keeps every cached file under 'all', with none reported missing, and debris is still debris", () => {
    const result = partitionCache([entry(`${OWN}.mp3`), entry('.tmp-abc.mp3')], CLIPS, 'all');
    expect(result.kept.map((e) => e.name)).toEqual([`${OWN}.mp3`]);
    expect(result.evictable).toEqual([]);
    expect(result.debris.map((e) => e.name)).toEqual(['.tmp-abc.mp3']);
    expect(result.missingKept).toEqual([]);
  });

  it('leaves an unrecognized foreign file out of every bucket, so the sweep never deletes it', () => {
    const result = partitionCache([entry('user-notes.txt'), entry('cover.png')], CLIPS, NONE);
    expect(result.kept).toEqual([]);
    expect(result.evictable).toEqual([]);
    expect(result.debris).toEqual([]);
  });
});

describe('planCacheSweep', () => {
  it('always unlinks crash debris, regardless of age', () => {
    const entries = [entry('.tmp-abc.mp3'), entry(`${SYNCED}.mp3.part`)];
    const plan = planCacheSweep(entries, CLIPS, NONE, NOW, POLICY);
    expect(plan.unlink.sort()).toEqual(['.tmp-abc.mp3', `${SYNCED}.mp3.part`].sort());
  });

  it('evicts a file past the TTL but keeps one inside it', () => {
    const entries = [entry(`${STALE}.mp3`, POLICY.ttlMs + DAY_MS), entry(`${SYNCED}.mp3`, DAY_MS)];
    const plan = planCacheSweep(entries, CLIPS, NONE, NOW, POLICY);
    expect(plan.unlink).toEqual([`${STALE}.mp3`]);
  });

  it('never evicts a kept file, however old', () => {
    const entries = [entry(`${OWN}.mp3`, POLICY.ttlMs * 100)];
    const plan = planCacheSweep(entries, CLIPS, new Set([OWN]), NOW, POLICY);
    expect(plan.unlink).toEqual([]);
  });

  it("unlinks only debris under 'all', however old or large the rest", () => {
    const entries = [entry(`${OWN}.mp3`, POLICY.ttlMs * 100), entry('.tmp-abc.mp3')];
    expect(planCacheSweep(entries, CLIPS, 'all', NOW, POLICY)).toEqual({ unlink: ['.tmp-abc.mp3'], missingKept: [] });
  });

  it('reports kept hashes whose file has vanished', () => {
    const plan = planCacheSweep([entry(`${OWN}.mp3`)], CLIPS, new Set([OWN, STALE]), NOW, POLICY);
    expect(plan.missingKept).toEqual([STALE]);
    expect(plan.unlink).toEqual([]);
  });

  it('is a no-op on an empty directory', () => {
    expect(planCacheSweep([], CLIPS, NONE, NOW, POLICY)).toEqual({ unlink: [], missingKept: [] });
  });

  it('reports every kept hash when the cache directory is empty (e.g. deleted by hand)', () => {
    const plan = planCacheSweep([], CLIPS, new Set([OWN, STALE]), NOW, POLICY);
    expect(plan.missingKept.sort()).toEqual([OWN, STALE].sort());
  });

  it('leaves foreign files strictly alone', () => {
    expect(planCacheSweep([entry('user-notes.txt', POLICY.ttlMs * 10)], IMAGES, NONE, NOW, POLICY).unlink).toEqual([]);
  });

  it('size-caps fresh files the TTL would never touch', () => {
    // The flood case: every file is brand new, so age collects none of them.
    const entries = Array.from({ length: 40 }, (_, i) => entry(`${i.toString(16).padStart(64, '0')}.mp3`, i * 1000, 10));
    const plan = planCacheSweep(entries, CLIPS, NONE, NOW, { ...POLICY, maxBytes: 100 });
    // 40 x 10 bytes = 400; capped at 100 means 30 evicted, coldest first.
    expect(plan.unlink).toHaveLength(30);
  });

  it('never size-evicts a kept file, however far over the cap', () => {
    const plan = planCacheSweep([entry(`${OWN}.mp3`, 0, 10_000)], CLIPS, new Set([OWN]), NOW, { ...POLICY, maxBytes: 1 });
    expect(plan.unlink).toEqual([]);
  });

  it('does not double-count a file evicted by the TTL against the size cap', () => {
    const stale = entry(`${STALE}.mp3`, POLICY.ttlMs + DAY_MS, 100);
    const fresh = entry(`${SYNCED}.mp3`, DAY_MS, 100);
    // The TTL removes 100 bytes, leaving 100: exactly at the cap, so the
    // survivor stays and the name appears once, not twice.
    const plan = planCacheSweep([stale, fresh], CLIPS, NONE, NOW, { ...POLICY, maxBytes: 100 });
    expect(plan.unlink).toEqual([`${STALE}.mp3`]);
  });

  it('leaves everything alone under the cap', () => {
    expect(planCacheSweep([entry(`${SYNCED}.webp`, DAY_MS)], IMAGES, NONE, NOW, POLICY).unlink).toEqual([]);
  });
});

describe('planEviction', () => {
  it('evicts nothing under or exactly at the cap', () => {
    expect(planEviction([entry('a.mp3', 0, 10)], 100)).toEqual([]);
    expect(planEviction([entry('a.mp3', 0, 100)], 100)).toEqual([]);
  });

  it('evicts coldest first (mtime is the last-used time) until it fits', () => {
    const hot = entry('hot.mp3', 0, 60);
    const warm = entry('warm.mp3', DAY_MS, 60);
    const cold = entry('cold.mp3', DAY_MS * 10, 60);
    // 180 total, cap 120 -> drop the single coldest.
    expect(planEviction([hot, warm, cold], 120).map((e) => e.name)).toEqual(['cold.mp3']);
  });

  it('keeps evicting until it actually fits, not just one entry', () => {
    // ageMs is how far in the PAST the mtime sits, so a.mp3 is the coldest.
    const entries = [entry('a.mp3', 30, 50), entry('b.mp3', 20, 50), entry('c.mp3', 10, 50)];
    expect(planEviction(entries, 50).map((e) => e.name)).toEqual(['a.mp3', 'b.mp3']);
  });

  it("does not mutate the caller's array", () => {
    const entries = [entry('a.mp3', 0, 60), entry('b.mp3', DAY_MS, 60)];
    planEviction(entries, 10);
    expect(entries.map((e) => e.name)).toEqual(['a.mp3', 'b.mp3']);
  });
});
