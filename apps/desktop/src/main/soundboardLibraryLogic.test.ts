import { describe, expect, it } from 'vitest';
import type { SoundboardCategory, SoundboardLibraryClip } from '@chickadee/shared';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  UNCATEGORIZED_CATEGORY_ID,
} from '@chickadee/shared';
import {
  MAX_SYNCED_CACHE_BYTES,
  SYNCED_CLIP_TTL_MS,
  addManifestClip,
  cacheFileHash,
  createCategory,
  deleteCategory,
  deriveClipName,
  ensureUncategorizedCategory,
  isCacheDebris,
  moveClipToCategory,
  normalizeCategoryEntry,
  normalizeManifestEntry,
  partitionCache,
  planCacheSweep,
  planSyncedEviction,
  reconcileOrphanCategories,
  reorderCategory,
  renameCategory,
  renameClip,
  setCategoryShared,
  setClipColor,
  setClipIcon,
  type CacheFileEntry,
} from './soundboardLibraryLogic';

const clip = (hash: string, categoryId: string = UNCATEGORIZED_CATEGORY_ID, name = 'Clip'): SoundboardLibraryClip => ({
  hash,
  name,
  durationMs: 1000,
  sizeBytes: 80_000,
  categoryId,
});

const ingested = (hash: string, name = 'Clip') => ({ hash, name, durationMs: 1000, sizeBytes: 80_000 });

const category = (id: string, shared: boolean, name = id): SoundboardCategory => ({ id, name, shared });

// Imported, not a literal: this pinned 48 and silently went stale when the cap moved.
const MAX_LOCAL_CAP = MAX_LOCAL_SOUNDBOARD_CLIPS;

describe('deriveClipName', () => {
  it('title-cases kebab- and snake_case basenames', () => {
    expect(deriveClipName('air-horn.wav')).toBe('Air Horn');
    expect(deriveClipName('sad_trombone.mp3')).toBe('Sad Trombone');
  });

  it('strips only the final extension', () => {
    expect(deriveClipName('my.clip.name.ogg')).toBe('My.clip.name');
  });

  it('falls back to a generic name for an empty/symbol-only basename', () => {
    expect(deriveClipName('.mp3')).toBe('Sound');
    expect(deriveClipName('---.wav')).toBe('Sound');
  });
});

describe('normalizeManifestEntry', () => {
  const base = { hash: 'h1', name: 'Clip', durationMs: 1000, sizeBytes: 80_000, categoryId: 'cat1' };

  it('accepts a well-formed entry with a string categoryId', () => {
    expect(normalizeManifestEntry(base)).toEqual(base);
  });

  it('migrates a legacy categoryId: null onto the reserved Uncategorized id', () => {
    expect(normalizeManifestEntry({ ...base, categoryId: null })).toEqual({ ...base, categoryId: UNCATEGORIZED_CATEGORY_ID });
  });

  it('rejects entries missing required fields or with wrong types', () => {
    expect(normalizeManifestEntry(null)).toBeNull();
    expect(normalizeManifestEntry({ ...base, hash: 5 })).toBeNull();
    expect(normalizeManifestEntry({ name: 'Clip', durationMs: 1000, sizeBytes: 80_000, categoryId: 'cat1' })).toBeNull();
    expect(normalizeManifestEntry({ ...base, durationMs: '1000' })).toBeNull();
  });

  it('rejects a pre-category (old-shape) entry missing categoryId — the intended drop-on-load behavior, no migration', () => {
    const { categoryId: _categoryId, ...oldShape } = base;
    expect(normalizeManifestEntry(oldShape)).toBeNull();
  });

  it('rejects a non-string, non-null categoryId', () => {
    expect(normalizeManifestEntry({ ...base, categoryId: 5 })).toBeNull();
  });

  it('preserves a valid icon', () => {
    expect(normalizeManifestEntry({ ...base, icon: 'bell' })).toEqual({ ...base, icon: 'bell' });
  });

  it('leaves the icon key absent for a pre-icon manifest entry', () => {
    expect(normalizeManifestEntry(base)).not.toHaveProperty('icon');
  });

  it('preserves a valid color', () => {
    expect(normalizeManifestEntry({ ...base, color: '#ff6700' })).toEqual({ ...base, color: '#ff6700' });
  });

  it('leaves the color key absent when uncolored', () => {
    expect(normalizeManifestEntry(base)).not.toHaveProperty('color');
  });

  it('STRIPS an invalid color but keeps the clip', () => {
    for (const bad of ['not-a-color', 'red', '#fff', 'rgb(0,0,0)', 42, null, {}]) {
      const result = normalizeManifestEntry({ ...base, color: bad });
      expect(result).toEqual(base);
      expect(result).not.toHaveProperty('color');
    }
  });
});

describe('ensureUncategorizedCategory', () => {
  it('prepends a shared-by-default Uncategorized category when none exists', () => {
    const result = ensureUncategorizedCategory([category('a', false)]);
    expect(result).toEqual([{ id: UNCATEGORIZED_CATEGORY_ID, name: 'Uncategorized', shared: true }, category('a', false)]);
  });

  it('is a no-op once Uncategorized already exists', () => {
    const existing = [category(UNCATEGORIZED_CATEGORY_ID, false, 'Renamed'), category('a', false)];
    expect(ensureUncategorizedCategory(existing)).toBe(existing);
  });

  it('seeds it for a brand-new (empty) library', () => {
    expect(ensureUncategorizedCategory([])).toEqual([{ id: UNCATEGORIZED_CATEGORY_ID, name: 'Uncategorized', shared: true }]);
  });
});

describe('normalizeCategoryEntry', () => {
  it('accepts a well-formed entry', () => {
    expect(normalizeCategoryEntry({ id: 'c1', name: 'Party', shared: true })).toEqual({ id: 'c1', name: 'Party', shared: true });
  });

  it('rejects entries missing required fields or with wrong types', () => {
    expect(normalizeCategoryEntry(null)).toBeNull();
    expect(normalizeCategoryEntry({ id: 'c1', name: 'Party' })).toBeNull();
    expect(normalizeCategoryEntry({ id: 'c1', name: 'Party', shared: 'yes' })).toBeNull();
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(normalizeCategoryEntry({ id: 'c1', name: '', shared: false })).toBeNull();
    expect(normalizeCategoryEntry({ id: 'c1', name: '   ', shared: false })).toBeNull();
  });

  it('trims and clamps an over-long name', () => {
    const entry = normalizeCategoryEntry({ id: 'c1', name: `  ${'x'.repeat(500)}  `, shared: false });
    expect(entry).not.toBeNull();
    expect(entry!.name.length).toBeLessThanOrEqual(40);
  });
});

describe('reconcileOrphanCategories', () => {
  it('resets categoryId to Uncategorized for clips referencing a category that no longer exists', () => {
    const clips = [clip('h1', 'gone'), clip('h2', 'kept')];
    const result = reconcileOrphanCategories(clips, [category('kept', false), category(UNCATEGORIZED_CATEGORY_ID, true)]);
    expect(result).toEqual([clip('h1', UNCATEGORIZED_CATEGORY_ID), clip('h2', 'kept')]);
  });

  it('leaves already-uncategorized clips and valid references untouched', () => {
    const clips = [clip('h1'), clip('h2', 'kept')];
    const result = reconcileOrphanCategories(clips, [category('kept', false), category(UNCATEGORIZED_CATEGORY_ID, true)]);
    expect(result).toEqual(clips);
  });
});

describe('addManifestClip', () => {
  it('adds a new entry, defaulting to Uncategorized', () => {
    const { manifest, changed } = addManifestClip([], ingested('h1'));
    expect(changed).toBe(true);
    expect(manifest).toEqual([clip('h1')]);
  });

  it('lands in a specific category when given one (e.g. that category\'s own Add Sound button)', () => {
    const { manifest, changed } = addManifestClip([], ingested('h1'), MAX_LOCAL_CAP, 'cat1');
    expect(changed).toBe(true);
    expect(manifest).toEqual([clip('h1', 'cat1')]);
  });

  it('is a no-op when the hash already exists, regardless of a different name', () => {
    const before = [clip('h1', UNCATEGORIZED_CATEGORY_ID, 'Old Name')];
    const { manifest, changed } = addManifestClip(before, ingested('h1', 'New Name'));
    expect(changed).toBe(false);
    expect(manifest).toBe(before);
  });

  it('leaves unrelated entries untouched', () => {
    const before = [clip('h1')];
    const { manifest } = addManifestClip(before, ingested('h2'));
    expect(manifest).toEqual([clip('h1'), clip('h2')]);
  });

  it('rejects a new clip once the library is at the max-clips cap', () => {
    const before = [clip('h1'), clip('h2')];
    const { manifest, changed, error } = addManifestClip(before, ingested('h3'), 2);
    expect(changed).toBe(false);
    expect(error).toBe('cap');
    expect(manifest).toBe(before);
  });

  it('still allows re-adding an existing hash at the cap (dedupe check runs first)', () => {
    const before = [clip('h1'), clip('h2')];
    const { manifest, changed, error } = addManifestClip(before, ingested('h1'), 2);
    expect(changed).toBe(false);
    expect(error).toBeUndefined();
    expect(manifest).toBe(before);
  });
});

describe('createCategory', () => {
  it('creates a new, initially-unshared category', () => {
    const result = createCategory([], 'c1', 'Party');
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.category).toEqual({ id: 'c1', name: 'Party', shared: false });
    expect(result.categories).toEqual([result.category]);
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(createCategory([], 'c1', '')).toEqual({ error: 'invalid-name' });
    expect(createCategory([], 'c1', '   ')).toEqual({ error: 'invalid-name' });
  });

  it('rejects once the total-category ceiling is reached', () => {
    const existing = [category('a', false), category('b', false)];
    expect(createCategory(existing, 'c', 'New', 2)).toEqual({ error: 'too-many-categories' });
  });
});

describe('renameCategory', () => {
  it('renames an existing category', () => {
    const result = renameCategory([category('a', false, 'Old')], 'a', 'New');
    expect(result).toEqual([category('a', false, 'New')]);
  });

  it('renames Uncategorized like any other category', () => {
    const result = renameCategory([category(UNCATEGORIZED_CATEGORY_ID, true, 'Uncategorized')], UNCATEGORIZED_CATEGORY_ID, 'Memes');
    expect(result).toEqual([category(UNCATEGORIZED_CATEGORY_ID, true, 'Memes')]);
  });

  it('rejects a nonexistent id', () => {
    expect(renameCategory([category('a', false)], 'missing', 'New')).toBeNull();
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(renameCategory([category('a', false)], 'a', '')).toBeNull();
    expect(renameCategory([category('a', false)], 'a', '   ')).toBeNull();
  });
});

describe('deleteCategory', () => {
  it('removes the category and cascades its clips to Uncategorized', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'b')];
    const categories = [category('a', true), category('b', false)];
    const result = deleteCategory(clips, categories, 'a');
    expect(result.categories).toEqual([category('b', false)]);
    expect(result.clips).toEqual([clip('h1'), clip('h2'), clip('h3', 'b')]);
  });

  it('is a no-op for a nonexistent id', () => {
    const clips = [clip('h1', 'a')];
    const categories = [category('a', false)];
    const result = deleteCategory(clips, categories, 'missing');
    expect(result.clips).toEqual(clips);
    expect(result.categories).toEqual(categories);
  });

  it('is a no-op cascade for an empty category', () => {
    const clips = [clip('h1', 'b')];
    const categories = [category('a', false), category('b', false)];
    const result = deleteCategory(clips, categories, 'a');
    expect(result.clips).toEqual(clips);
    expect(result.categories).toEqual([category('b', false)]);
  });

  it('refuses to delete the permanent Uncategorized category', () => {
    const clips = [clip('h1')];
    const categories = [category(UNCATEGORIZED_CATEGORY_ID, true), category('a', false)];
    const result = deleteCategory(clips, categories, UNCATEGORIZED_CATEGORY_ID);
    expect(result.clips).toEqual(clips);
    expect(result.categories).toEqual(categories);
  });
});

describe('moveClipToCategory', () => {
  it('moves a clip to a new category, appended to the end', () => {
    const result = moveClipToCategory([clip('h1')], [category('a', false)], 'h1', 'a');
    expect(result).toEqual({ clips: [clip('h1', 'a')] });
  });

  it('moves a clip back to Uncategorized', () => {
    const result = moveClipToCategory([clip('h1', 'a')], [category('a', false)], 'h1', UNCATEGORIZED_CATEGORY_ID);
    expect(result).toEqual({ clips: [clip('h1')] });
  });

  it('is a no-op for a nonexistent hash', () => {
    const clips = [clip('h1')];
    const result = moveClipToCategory(clips, [category('a', false)], 'missing', 'a');
    expect(result).toEqual({ clips });
  });

  it('with no beforeHash, moves a clip to the END of the whole list (so also the end of its category once filtered) — true even when already in that category', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'b')];
    const result = moveClipToCategory(clips, [category('a', true), category('b', false)], 'h1', 'a');
    expect(result).toEqual({ clips: [clip('h2', 'a'), clip('h3', 'b'), clip('h1', 'a')] });
  });

  it('is a true no-op when moving to the same category immediately before itself', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a')];
    const result = moveClipToCategory(clips, [category('a', false)], 'h1', 'a', 'h1');
    expect(result).toEqual({ clips });
  });

  it('reorders within the same category by inserting before another clip', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'a')];
    const result = moveClipToCategory(clips, [category('a', false)], 'h3', 'a', 'h1');
    expect(result).toEqual({ clips: [clip('h3', 'a'), clip('h1', 'a'), clip('h2', 'a')] });
  });

  it('moves across categories AND positions it before a specific clip in the destination', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'b'), clip('h3', 'b')];
    const result = moveClipToCategory(clips, [category('a', false), category('b', false)], 'h1', 'b', 'h3');
    expect(result).toEqual({ clips: [clip('h2', 'b'), clip('h1', 'b'), clip('h3', 'b')] });
  });

  it('falls back to appending at the end if beforeHash does not exist', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a')];
    const result = moveClipToCategory(clips, [category('a', false)], 'h1', 'a', 'missing');
    expect(result).toEqual({ clips: [clip('h2', 'a'), clip('h1', 'a')] });
  });

  it('rejects moving into a shared category at capacity', () => {
    const clips = [...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(`a${i}`, 'a')), clip('x')];
    const result = moveClipToCategory(clips, [category('a', true)], 'x', 'a');
    expect(result).toEqual({ error: 'too-many-active-clips' });
  });

  it('allows pure reordering within an already-full shared category (cap check treats it as already counted)', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a'));
    const result = moveClipToCategory(clips, [category('a', true)], '5', 'a', '0');
    expect('error' in result).toBe(false);
  });
});

describe('renameClip', () => {
  it('renames an existing clip', () => {
    const result = renameClip([clip('h1', UNCATEGORIZED_CATEGORY_ID, 'Old')], 'h1', 'New');
    expect(result).toEqual([clip('h1', UNCATEGORIZED_CATEGORY_ID, 'New')]);
  });

  it('rejects a nonexistent hash', () => {
    expect(renameClip([clip('h1')], 'missing', 'New')).toBeNull();
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(renameClip([clip('h1')], 'h1', '')).toBeNull();
    expect(renameClip([clip('h1')], 'h1', '   ')).toBeNull();
  });

  it('trims and clamps an over-long name', () => {
    const result = renameClip([clip('h1')], 'h1', `  ${'x'.repeat(500)}  `);
    expect(result).not.toBeNull();
    expect(result![0].name.length).toBeLessThanOrEqual(80);
  });
});

describe('setClipIcon', () => {
  it('sets an allowlisted icon', () => {
    const result = setClipIcon([clip('h1')], 'h1', 'bell');
    expect(result).not.toBeNull();
    expect(result![0]).toMatchObject({ hash: 'h1', icon: 'bell' });
  });

  it('replaces an existing icon', () => {
    const result = setClipIcon([{ ...clip('h1'), icon: 'bell' }], 'h1', 'drum');
    expect(result![0].icon).toBe('drum');
  });

  it('clears the icon on null, DELETING the key rather than storing a falsy value', () => {
    // Absent has to look identical to a never-iconed clip, both on disk and on
    // the wire — an `icon: undefined` key would serialize differently.
    const result = setClipIcon([{ ...clip('h1'), icon: 'bell' }], 'h1', null);
    expect(result).not.toBeNull();
    expect(result![0]).not.toHaveProperty('icon');
  });

  it('clearing an already-iconless clip is a harmless no-op', () => {
    const result = setClipIcon([clip('h1')], 'h1', null);
    expect(result![0]).not.toHaveProperty('icon');
  });

  it('rejects a nonexistent hash', () => {
    expect(setClipIcon([clip('h1')], 'missing', 'bell')).toBeNull();
  });

  it('rejects an off-allowlist icon', () => {
    expect(setClipIcon([clip('h1')], 'h1', 'not-a-real-icon')).toBeNull();
    expect(setClipIcon([clip('h1')], 'h1', 'constructor')).toBeNull();
    expect(setClipIcon([clip('h1')], 'h1', 42)).toBeNull();
  });

  it('leaves other clips referentially untouched', () => {
    const other = clip('h2');
    const result = setClipIcon([clip('h1'), other], 'h1', 'bell');
    expect(result![1]).toBe(other);
  });
});

describe('setClipColor', () => {
  it('sets a valid hex color', () => {
    const result = setClipColor([clip('h1')], 'h1', '#ff6700');
    expect(result).not.toBeNull();
    expect(result![0]).toMatchObject({ hash: 'h1', color: '#ff6700' });
  });

  it('replaces an existing color', () => {
    const result = setClipColor([{ ...clip('h1'), color: '#ff6700' }], 'h1', '#8b5cf6');
    expect(result![0].color).toBe('#8b5cf6');
  });

  it('clears the color on null, deleting the property', () => {
    const result = setClipColor([{ ...clip('h1'), color: '#ff6700' }], 'h1', null);
    expect(result).not.toBeNull();
    expect(result![0]).not.toHaveProperty('color');
  });

  it('clears the color on empty string, deleting the property', () => {
    const result = setClipColor([{ ...clip('h1'), color: '#ff6700' }], 'h1', '');
    expect(result).not.toBeNull();
    expect(result![0]).not.toHaveProperty('color');
  });

  it('clearing an already-uncolored clip is a harmless no-op', () => {
    const result = setClipColor([clip('h1')], 'h1', null);
    expect(result![0]).not.toHaveProperty('color');
  });

  it('rejects a nonexistent hash', () => {
    expect(setClipColor([clip('h1')], 'missing', '#ff6700')).toBeNull();
  });

  it('rejects an invalid color string or non-string', () => {
    expect(setClipColor([clip('h1')], 'h1', 'not-a-color')).toBeNull();
    expect(setClipColor([clip('h1')], 'h1', 'red')).toBeNull();
    expect(setClipColor([clip('h1')], 'h1', '#fff')).toBeNull();
    expect(setClipColor([clip('h1')], 'h1', 42)).toBeNull();
  });

  it('leaves other clips referentially untouched', () => {
    const other = clip('h2');
    const result = setClipColor([clip('h1'), other], 'h1', '#ff6700');
    expect(result![1]).toBe(other);
  });
});

describe('setCategoryShared', () => {
  it('shares a category under the cap', () => {
    const result = setCategoryShared([clip('h1', 'a')], [category('a', false)], 'a', true);
    expect(result).toEqual({ categories: [category('a', true)] });
  });

  it('allows sharing a 3rd category — only the clip total is capped', () => {
    const categories = [category('a', true), category('b', true), category('c', false)];
    const result = setCategoryShared([], categories, 'c', true);
    expect(result).toEqual({ categories: [category('a', true), category('b', true), category('c', true)] });
  });

  it('rejects sharing a category that would push active clips over the cap', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS + 1 }, (_, i) => clip(String(i), 'a'));
    const result = setCategoryShared(clips, [category('a', false)], 'a', true);
    expect(result).toEqual({ error: 'too-many-active-clips' });
  });

  it('always allows unsharing', () => {
    const clips = Array.from({ length: 20 }, (_, i) => clip(String(i), 'a'));
    const result = setCategoryShared(clips, [category('a', true)], 'a', false);
    expect(result).toEqual({ categories: [category('a', false)] });
  });

  it('unsharing Uncategorized works like any other category', () => {
    const result = setCategoryShared([], [category(UNCATEGORIZED_CATEGORY_ID, true)], UNCATEGORIZED_CATEGORY_ID, false);
    expect(result).toEqual({ categories: [category(UNCATEGORIZED_CATEGORY_ID, false)] });
  });
});

// --- Cache directory decisions ---

const NOW = 1_700_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A syntactically valid lowercase sha256 digest — filenames are parsed with the real hash validator, not a loose split. */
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
  it('extracts the hash from a well-formed cache filename', () => {
    expect(cacheFileHash(`${OWN}.mp3`)).toBe(OWN);
  });

  it('rejects anything that is not a <sha256>.mp3', () => {
    expect(cacheFileHash(`${OWN}.part`)).toBeNull();
    expect(cacheFileHash(`${OWN}.mp3.part`)).toBeNull();
    expect(cacheFileHash('.tmp-9f1c-4b2a.mp3')).toBeNull();
    expect(cacheFileHash('notes.txt')).toBeNull();
    expect(cacheFileHash('.mp3')).toBeNull();
  });

  it('rejects a hash that is the wrong length or not lowercase hex', () => {
    expect(cacheFileHash('abc123.mp3')).toBeNull();
    expect(cacheFileHash(`${OWN.toUpperCase()}.mp3`)).toBeNull();
    expect(cacheFileHash(`${'g'.repeat(64)}.mp3`)).toBeNull();
  });
});

describe('isCacheDebris', () => {
  it('recognizes an ingest temp file and a receive partial', () => {
    expect(isCacheDebris('.tmp-9f1c-4b2a.mp3')).toBe(true);
    expect(isCacheDebris(`${SYNCED}.mp3.part`)).toBe(true);
  });

  it('does not treat a real cached clip or a foreign file as debris', () => {
    expect(isCacheDebris(`${OWN}.mp3`)).toBe(false);
    expect(isCacheDebris('notes.txt')).toBe(false);
  });
});

describe('partitionCache', () => {
  it('splits files by whether the manifest claims their hash', () => {
    const entries = [entry(`${OWN}.mp3`), entry(`${SYNCED}.mp3`), entry('.tmp-abc.mp3')];
    const result = partitionCache(entries, new Set([OWN]));
    expect(result.own.map((e) => e.name)).toEqual([`${OWN}.mp3`]);
    expect(result.synced.map((e) => e.name)).toEqual([`${SYNCED}.mp3`]);
    expect(result.debris.map((e) => e.name)).toEqual(['.tmp-abc.mp3']);
    expect(result.missingOwnHashes).toEqual([]);
  });

  it('reports manifest hashes with no backing file', () => {
    const result = partitionCache([entry(`${OWN}.mp3`)], new Set([OWN, STALE]));
    expect(result.missingOwnHashes).toEqual([STALE]);
  });

  it('leaves an unrecognized foreign file out of every bucket, so the sweep never deletes it', () => {
    const result = partitionCache([entry('user-notes.txt'), entry('cover.png')], new Set());
    expect(result.own).toEqual([]);
    expect(result.synced).toEqual([]);
    expect(result.debris).toEqual([]);
  });
});

describe('planCacheSweep', () => {
  it('always unlinks crash debris, regardless of age', () => {
    const entries = [entry('.tmp-abc.mp3'), entry(`${SYNCED}.mp3.part`)];
    const plan = planCacheSweep(entries, new Set(), NOW);
    expect(plan.unlink.sort()).toEqual(['.tmp-abc.mp3', `${SYNCED}.mp3.part`].sort());
  });

  it('evicts a synced clip past the TTL but keeps one inside it', () => {
    const entries = [entry(`${STALE}.mp3`, SYNCED_CLIP_TTL_MS + DAY_MS), entry(`${SYNCED}.mp3`, DAY_MS)];
    const plan = planCacheSweep(entries, new Set(), NOW);
    expect(plan.unlink).toEqual([`${STALE}.mp3`]);
  });

  it('never evicts the user\'s own clips, however old', () => {
    const entries = [entry(`${OWN}.mp3`, SYNCED_CLIP_TTL_MS * 100)];
    const plan = planCacheSweep(entries, new Set([OWN]), NOW);
    expect(plan.unlink).toEqual([]);
  });

  it('reports manifest entries whose cache file has vanished', () => {
    const plan = planCacheSweep([entry(`${OWN}.mp3`)], new Set([OWN, STALE]), NOW);
    expect(plan.missingOwnHashes).toEqual([STALE]);
    expect(plan.unlink).toEqual([]);
  });

  it('is a no-op on an empty directory', () => {
    expect(planCacheSweep([], new Set(), NOW)).toEqual({ unlink: [], missingOwnHashes: [] });
  });

  it('reports every manifest hash when the cache directory is empty (e.g. deleted by hand)', () => {
    const plan = planCacheSweep([], new Set([OWN, STALE]), NOW);
    expect(plan.missingOwnHashes.sort()).toEqual([OWN, STALE].sort());
  });

  it('size-caps fresh synced clips the TTL would never touch', () => {
    // The flood case: every clip is brand new, so age collects none of them.
    const entries = Array.from({ length: 40 }, (_, i) =>
      entry(`${i.toString(16).padStart(64, '0')}.mp3`, i * 1000, 10),
    );
    const plan = planCacheSweep(entries, new Set(), NOW, SYNCED_CLIP_TTL_MS, 100);
    // 40 x 10 bytes = 400; capped at 100 means 30 evicted, coldest first.
    expect(plan.unlink).toHaveLength(30);
  });

  it('never size-evicts the user\'s own clips, however far over the cap', () => {
    const entries = [entry(`${OWN}.mp3`, 0, 10_000)];
    const plan = planCacheSweep(entries, new Set([OWN]), NOW, SYNCED_CLIP_TTL_MS, 1);
    expect(plan.unlink).toEqual([]);
  });

  it('does not double-count a clip evicted by the TTL against the size cap', () => {
    const stale = entry(`${STALE}.mp3`, SYNCED_CLIP_TTL_MS + DAY_MS, 100);
    const fresh = entry(`${SYNCED}.mp3`, DAY_MS, 100);
    // The TTL removes 100 bytes, leaving 100 — exactly at the cap, so the
    // survivor stays and the name appears once, not twice.
    const plan = planCacheSweep([stale, fresh], new Set(), NOW, SYNCED_CLIP_TTL_MS, 100);
    expect(plan.unlink).toEqual([`${STALE}.mp3`]);
  });

  it('leaves everything alone when the synced bucket is under the real cap', () => {
    const entries = [entry(`${SYNCED}.mp3`, DAY_MS, 88_000)];
    expect(planCacheSweep(entries, new Set(), NOW).unlink).toEqual([]);
  });
});

describe('planSyncedEviction', () => {
  it('evicts nothing when already under the cap', () => {
    expect(planSyncedEviction([entry('a.mp3', 0, 10)], 100)).toEqual([]);
  });

  it('evicts nothing when exactly at the cap', () => {
    expect(planSyncedEviction([entry('a.mp3', 0, 100)], 100)).toEqual([]);
  });

  it('evicts coldest-first (mtime is the last-used timestamp) until it fits', () => {
    const hot = entry('hot.mp3', 0, 60);
    const warm = entry('warm.mp3', DAY_MS, 60);
    const cold = entry('cold.mp3', DAY_MS * 10, 60);
    const evicted = planSyncedEviction([hot, warm, cold], 120);
    // 180 total, cap 120 -> drop the single coldest.
    expect(evicted.map((e) => e.name)).toEqual(['cold.mp3']);
  });

  it('keeps evicting until it actually fits, not just one entry', () => {
    // ageMs is how far in the PAST the mtime sits, so a.mp3 is the coldest.
    const entries = [entry('a.mp3', 30, 50), entry('b.mp3', 20, 50), entry('c.mp3', 10, 50)];
    const evicted = planSyncedEviction(entries, 50);
    expect(evicted.map((e) => e.name)).toEqual(['a.mp3', 'b.mp3']);
  });

  it('does not mutate the caller\'s array', () => {
    const entries = [entry('a.mp3', 0, 60), entry('b.mp3', DAY_MS, 60)];
    const snapshot = entries.map((e) => e.name);
    planSyncedEviction(entries, 10);
    expect(entries.map((e) => e.name)).toEqual(snapshot);
  });

  it('uses a real-world default far above honest usage', () => {
    // ~88KB/clip: a normal library never approaches this.
    expect(MAX_SYNCED_CACHE_BYTES / 88_000).toBeGreaterThan(2000);
  });
});

describe('reorderCategory', () => {
  const cats = () => [category('a', true), category('b', false), category('c', true)];

  it('moves a category before the target', () => {
    expect(reorderCategory(cats(), 'c', 'a').map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });

  it('moves to the end when beforeId is null', () => {
    expect(reorderCategory(cats(), 'a', null).map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });

  it('is a no-op for an unknown id', () => {
    const before = cats();
    expect(reorderCategory(before, 'nope', 'a').map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('appends when the target id is unknown, rather than dropping the category', () => {
    expect(reorderCategory(cats(), 'a', 'nope').map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });

  it('is a no-op when moving a category before itself', () => {
    const before = cats();
    expect(reorderCategory(before, 'b', 'b')).toBe(before);
  });

  it('never mutates its input', () => {
    const before = cats();
    const snapshot = before.map((x) => x.id);
    reorderCategory(before, 'c', 'a');
    expect(before.map((x) => x.id)).toEqual(snapshot);
  });

  // Uncategorized is undeletable but deliberately NOT pinned to position 0 —
  // otherwise a user could never put their main category on hotkey position 1.
  it('can move the permanent Uncategorized category', () => {
    const list = [category(UNCATEGORIZED_CATEGORY_ID, true), category('a', true)];
    expect(reorderCategory(list, UNCATEGORIZED_CATEGORY_ID, null).map((x) => x.id)).toEqual([
      'a',
      UNCATEGORIZED_CATEGORY_ID,
    ]);
  });
});
