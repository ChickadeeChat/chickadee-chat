import { describe, expect, it } from 'vitest';
import type { SoundboardCategory, SoundboardLibraryClip } from '@chickadee/shared';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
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
  defaultCategories,
  isCacheDebris,
  legacySharedCategoryIds,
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
  setCategoryExclusive,
  setCategoryShared,
  setClipColor,
  setClipIcon,
  setClipShared,
  type CacheFileEntry,
} from './soundboardLibraryLogic';

const clip = (
  hash: string,
  categoryId: string = UNCATEGORIZED_CATEGORY_ID,
  name = 'Clip',
  shared = false,
): SoundboardLibraryClip => ({
  hash,
  name,
  durationMs: 1000,
  sizeBytes: 80_000,
  categoryId,
  shared,
});

const ingested = (hash: string, name = 'Clip') => ({ hash, name, durationMs: 1000, sizeBytes: 80_000 });

const category = (id: string, name = id): SoundboardCategory => ({ id, name });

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

  // A filename is the one name source the user never typed, so it is the one
  // that routinely overruns the cap the manager's two columns are sized for.
  it('clamps a long filename to the clip-name cap', () => {
    const derived = deriveClipName(`${'a'.repeat(200)}.mp3`);
    expect(derived).toHaveLength(MAX_SOUNDBOARD_CLIP_NAME_LEN);
  });

  it('falls back to a generic name for an empty/symbol-only basename', () => {
    expect(deriveClipName('.mp3')).toBe('Sound');
    expect(deriveClipName('---.wav')).toBe('Sound');
  });
});

describe('normalizeManifestEntry', () => {
  const base = { hash: 'h1', name: 'Clip', durationMs: 1000, sizeBytes: 80_000, categoryId: 'cat1', shared: false };

  it('accepts a well-formed entry with a string categoryId', () => {
    expect(normalizeManifestEntry(base)).toEqual(base);
  });

  it('preserves an explicit shared flag', () => {
    expect(normalizeManifestEntry({ ...base, shared: true })).toEqual({ ...base, shared: true });
  });

  // The whole-category -> per-clip migration. A library written before the flag
  // moved has no `shared` on the clip, so it inherits the category's old one.
  it('inherits a missing shared flag from the legacy shared-category set', () => {
    const { shared: _shared, ...legacy } = base;
    expect(normalizeManifestEntry(legacy, new Set(['cat1']))).toEqual({ ...base, shared: true });
    expect(normalizeManifestEntry(legacy, new Set(['other']))).toEqual({ ...base, shared: false });
  });

  it('defaults a missing shared flag to inactive when no legacy set is given', () => {
    const { shared: _shared, ...legacy } = base;
    expect(normalizeManifestEntry(legacy)).toEqual({ ...base, shared: false });
  });

  it('migrates a legacy categoryId: null onto the reserved Uncategorized id', () => {
    expect(normalizeManifestEntry({ ...base, categoryId: null })).toEqual({ ...base, categoryId: UNCATEGORIZED_CATEGORY_ID });
  });

  // The inherit lookup must use the RESOLVED id, or a legacy null-category clip
  // silently loses the shared-by-default Uncategorized row it belongs to.
  it('inherits via the RESOLVED category id for a legacy categoryId: null', () => {
    const { shared: _shared, ...legacy } = base;
    expect(normalizeManifestEntry({ ...legacy, categoryId: null }, new Set([UNCATEGORIZED_CATEGORY_ID]))).toEqual({
      ...base,
      categoryId: UNCATEGORIZED_CATEGORY_ID,
      shared: true,
    });
  });

  it('rejects entries missing required fields or with wrong types', () => {
    expect(normalizeManifestEntry(null)).toBeNull();
    expect(normalizeManifestEntry({ ...base, hash: 5 })).toBeNull();
    expect(normalizeManifestEntry({ name: 'Clip', durationMs: 1000, sizeBytes: 80_000, categoryId: 'cat1' })).toBeNull();
    expect(normalizeManifestEntry({ ...base, durationMs: '1000' })).toBeNull();
  });

  it('treats a non-boolean shared as absent rather than dropping the clip', () => {
    expect(normalizeManifestEntry({ ...base, shared: 'yes' }, new Set(['cat1']))).toEqual({ ...base, shared: true });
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

describe('defaultCategories', () => {
  // A first-run seed, deliberately NOT re-applied on load: zero categories is a
  // legal state, and re-seeding would resurrect one the user had just deleted.
  it('is a single Uncategorized category', () => {
    expect(defaultCategories()).toEqual([{ id: UNCATEGORIZED_CATEGORY_ID, name: 'Uncategorized' }]);
  });

  it('returns a fresh array each call, so callers can mutate their own copy', () => {
    expect(defaultCategories()).not.toBe(defaultCategories());
  });
});

describe('legacySharedCategoryIds', () => {
  it('collects the ids a pre-per-clip manifest marked shared', () => {
    const raw = [
      { id: UNCATEGORIZED_CATEGORY_ID, name: 'Uncategorized', shared: false },
      { id: 'a', name: 'A', shared: true },
      { id: 'b', name: 'B', shared: false },
    ];
    expect(legacySharedCategoryIds(raw)).toEqual(new Set(['a']));
  });

  // The seed row used to be `shared: true`, so a
  // manifest with no row for it had shared clips sitting in it.
  it('adds Uncategorized when the raw list has no row for it', () => {
    expect(legacySharedCategoryIds([{ id: 'a', name: 'A', shared: true }])).toEqual(
      new Set(['a', UNCATEGORIZED_CATEGORY_ID]),
    );
    expect(legacySharedCategoryIds([])).toEqual(new Set([UNCATEGORIZED_CATEGORY_ID]));
    expect(legacySharedCategoryIds('not an array')).toEqual(new Set([UNCATEGORIZED_CATEGORY_ID]));
  });

  it('respects an explicitly unshared Uncategorized row', () => {
    const raw = [{ id: UNCATEGORIZED_CATEGORY_ID, name: 'Uncategorized', shared: false }];
    expect(legacySharedCategoryIds(raw)).toEqual(new Set());
  });

  it('ignores malformed entries and a non-boolean shared', () => {
    const raw = [null, 'x', { name: 'no id', shared: true }, { id: 'a', shared: 'yes' }, { id: 'b', shared: true }];
    expect(legacySharedCategoryIds(raw)).toEqual(new Set(['b', UNCATEGORIZED_CATEGORY_ID]));
  });
});

describe('normalizeCategoryEntry', () => {
  it('accepts a well-formed entry', () => {
    expect(normalizeCategoryEntry({ id: 'c1', name: 'Party' })).toEqual({ id: 'c1', name: 'Party' });
  });

  it('DROPS a legacy shared flag rather than rejecting the category', () => {
    // legacySharedCategoryIds read it off the raw object before this ran.
    expect(normalizeCategoryEntry({ id: 'c1', name: 'Party', shared: true })).toEqual({ id: 'c1', name: 'Party' });
  });

  it('rejects entries missing required fields or with wrong types', () => {
    expect(normalizeCategoryEntry(null)).toBeNull();
    expect(normalizeCategoryEntry({ id: 'c1' })).toBeNull();
    expect(normalizeCategoryEntry({ name: 'Party' })).toBeNull();
    expect(normalizeCategoryEntry({ id: 5, name: 'Party' })).toBeNull();
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(normalizeCategoryEntry({ id: 'c1', name: '' })).toBeNull();
    expect(normalizeCategoryEntry({ id: 'c1', name: '   ' })).toBeNull();
  });

  it('trims and clamps an over-long name', () => {
    const entry = normalizeCategoryEntry({ id: 'c1', name: `  ${'x'.repeat(500)}  ` });
    expect(entry).not.toBeNull();
    expect(entry!.name.length).toBeLessThanOrEqual(40);
  });
});

describe('reconcileOrphanCategories', () => {
  // The FIRST category, not the reserved id — which the user may have deleted.
  it('resets a clip referencing a category that no longer exists to the first one', () => {
    const clips = [clip('h1', 'gone'), clip('h2', 'kept')];
    const cats = [category('kept'), category(UNCATEGORIZED_CATEGORY_ID)];
    expect(reconcileOrphanCategories(clips, cats)).toEqual([clip('h1', 'kept'), clip('h2', 'kept')]);
  });

  it('falls back to the first category even when the reserved one is absent', () => {
    const cats = [category('party'), category('rare')];
    expect(reconcileOrphanCategories([clip('h1', 'gone')], cats)).toEqual([clip('h1', 'party')]);
  });

  it('leaves valid references untouched', () => {
    const clips = [clip('h1', 'kept'), clip('h2', UNCATEGORIZED_CATEGORY_ID)];
    const cats = [category('kept'), category(UNCATEGORIZED_CATEGORY_ID)];
    expect(reconcileOrphanCategories(clips, cats)).toEqual(clips);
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

  it('carries the caller\'s shared decision onto the new entry', () => {
    const { manifest } = addManifestClip([], ingested('h1'), MAX_LOCAL_CAP, 'cat1', true);
    expect(manifest).toEqual([clip('h1', 'cat1', 'Clip', true)]);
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
  it('creates a new, empty category', () => {
    const result = createCategory([], 'c1', 'Party');
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.category).toEqual({ id: 'c1', name: 'Party' });
    expect(result.categories).toEqual([result.category]);
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(createCategory([], 'c1', '')).toEqual({ error: 'invalid-name' });
    expect(createCategory([], 'c1', '   ')).toEqual({ error: 'invalid-name' });
  });

  it('rejects once the total-category ceiling is reached', () => {
    const existing = [category('a'), category('b')];
    expect(createCategory(existing, 'c', 'New', 2)).toEqual({ error: 'too-many-categories' });
  });
});

describe('renameCategory', () => {
  it('renames an existing category', () => {
    const result = renameCategory([category('a', 'Old')], 'a', 'New');
    expect(result).toEqual([category('a', 'New')]);
  });

  it('renames Uncategorized like any other category', () => {
    const result = renameCategory([category(UNCATEGORIZED_CATEGORY_ID, 'Uncategorized')], UNCATEGORIZED_CATEGORY_ID, 'Memes');
    expect(result).toEqual([category(UNCATEGORIZED_CATEGORY_ID, 'Memes')]);
  });

  it('rejects a nonexistent id', () => {
    expect(renameCategory([category('a')], 'missing', 'New')).toBeNull();
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(renameCategory([category('a')], 'a', '')).toBeNull();
    expect(renameCategory([category('a')], 'a', '   ')).toBeNull();
  });
});

describe('deleteCategory', () => {
  it('removes the category and cascades its clips to the first survivor', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'b')];
    const result = deleteCategory(clips, [category('a'), category('b')], 'a');
    expect(result.categories).toEqual([category('b')]);
    expect(result.clips).toEqual([clip('h1', 'b'), clip('h2', 'b'), clip('h3', 'b')]);
    expect(result.removed).toEqual([]);
  });

  it('cascades to the FIRST survivor in category order, not the reserved id', () => {
    const clips = [clip('h1', 'gone')];
    const cats = [category('first'), category('gone'), category(UNCATEGORIZED_CATEGORY_ID)];
    expect(deleteCategory(clips, cats, 'gone').clips).toEqual([clip('h1', 'first')]);
  });

  // Once a second category exists the reserved row is just another category.
  it('deletes the reserved Uncategorized category like any other', () => {
    const clips = [clip('h1'), clip('h2', 'a')];
    const cats = [category(UNCATEGORIZED_CATEGORY_ID), category('a')];
    const result = deleteCategory(clips, cats, UNCATEGORIZED_CATEGORY_ID);
    expect(result.categories).toEqual([category('a')]);
    expect(result.clips).toEqual([clip('h1', 'a'), clip('h2', 'a')]);
    expect(result.removed).toEqual([]);
  });

  it('is a no-op for a nonexistent id', () => {
    const clips = [clip('h1', 'a')];
    const cats = [category('a')];
    const result = deleteCategory(clips, cats, 'missing');
    expect(result.clips).toBe(clips);
    expect(result.categories).toBe(cats);
    expect(result.removed).toEqual([]);
  });

  it('is a no-op cascade for an empty category', () => {
    const clips = [clip('h1', 'b')];
    const result = deleteCategory(clips, [category('a'), category('b')], 'a');
    expect(result.clips).toEqual(clips);
    expect(result.categories).toEqual([category('b')]);
  });

  // Nothing survives to cascade onto, so the clips go with it — and nothing is
  // reseeded: an empty library is a state the user can deliberately reach.
  it('deleting the LAST category takes its clips and leaves no categories', () => {
    const clips = [clip('h1', 'party'), clip('h2', 'party')];
    const result = deleteCategory(clips, [category('party', 'Party Sounds')], 'party');
    expect(result.clips).toEqual([]);
    expect(result.categories).toEqual([]);
  });

  it('deletes the reserved Uncategorized row even as the last one', () => {
    const result = deleteCategory([clip('h1')], [category(UNCATEGORIZED_CATEGORY_ID)], UNCATEGORIZED_CATEGORY_ID);
    expect(result.categories).toEqual([]);
    expect(result.removed).toEqual(['h1']);
  });

  // The caller unlinks these: it is the one clip-deleting path that doesn't go
  // through removeClip, and the bytes would otherwise look like peer-synced
  // clips until the 30-day sweep collected them.
  it('reports the dropped clips so their cache files can be unlinked', () => {
    const clips = [clip('h1', 'party'), clip('h2', 'party')];
    expect(deleteCategory(clips, [category('party')], 'party').removed).toEqual(['h1', 'h2']);
  });

  it('empties an already-clipless last category with nothing to unlink', () => {
    const result = deleteCategory([], [category(UNCATEGORIZED_CATEGORY_ID)], UNCATEGORIZED_CATEGORY_ID);
    expect(result.categories).toEqual([]);
    expect(result.removed).toEqual([]);
  });
});

describe('moveClipToCategory', () => {
  it('moves a clip to a new category, appended to the end', () => {
    expect(moveClipToCategory([clip('h1')], 'h1', 'a')).toEqual([clip('h1', 'a')]);
  });

  it('moves a clip back to Uncategorized', () => {
    expect(moveClipToCategory([clip('h1', 'a')], 'h1', UNCATEGORIZED_CATEGORY_ID)).toEqual([clip('h1')]);
  });

  it('is a no-op for a nonexistent hash', () => {
    const clips = [clip('h1')];
    expect(moveClipToCategory(clips, 'missing', 'a')).toBe(clips);
  });

  it('with no beforeHash, moves a clip to the END of the whole list (so also the end of its category once filtered) — true even when already in that category', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'b')];
    expect(moveClipToCategory(clips, 'h1', 'a')).toEqual([clip('h2', 'a'), clip('h3', 'b'), clip('h1', 'a')]);
  });

  it('is a true no-op when moving to the same category immediately before itself', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a')];
    expect(moveClipToCategory(clips, 'h1', 'a', 'h1')).toBe(clips);
  });

  it('reorders within the same category by inserting before another clip', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'a')];
    expect(moveClipToCategory(clips, 'h3', 'a', 'h1')).toEqual([clip('h3', 'a'), clip('h1', 'a'), clip('h2', 'a')]);
  });

  it('moves across categories AND positions it before a specific clip in the destination', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'b'), clip('h3', 'b')];
    expect(moveClipToCategory(clips, 'h1', 'b', 'h3')).toEqual([clip('h2', 'b'), clip('h1', 'b'), clip('h3', 'b')]);
  });

  it('falls back to appending at the end if beforeHash does not exist', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a')];
    expect(moveClipToCategory(clips, 'h1', 'a', 'missing')).toEqual([clip('h2', 'a'), clip('h1', 'a')]);
  });

  // `shared` travels with the clip, so there is no destination that can breach
  // the cap and nothing left for a move to fail on.
  it('carries the clip\'s active state across a move, even at capacity', () => {
    const clips = [
      ...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(`a${i}`, 'a', 'Clip', true)),
      clip('x', UNCATEGORIZED_CATEGORY_ID, 'Clip', false),
    ];
    const moved = moveClipToCategory(clips, 'x', 'a');
    expect(moved.find((c) => c.hash === 'x')).toEqual(clip('x', 'a', 'Clip', false));
    expect(moved.filter((c) => c.shared)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });
});

describe('setClipShared', () => {
  it('activates a clip under the cap', () => {
    const result = setClipShared([clip('h1', 'a')], 'h1', true);
    expect(result).toEqual({ clips: [clip('h1', 'a', 'Clip', true)] });
  });

  it('deactivates without a cap check, since retracting can only lower the total', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a', 'Clip', true));
    const result = setClipShared(clips, '0', false);
    expect('error' in result).toBe(false);
  });

  it('rejects activating one more at capacity', () => {
    const clips = [
      ...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(`a${i}`, 'a', 'Clip', true)),
      clip('x'),
    ];
    expect(setClipShared(clips, 'x', true)).toEqual({ error: 'too-many-active-clips' });
  });

  it('is a no-op for a nonexistent hash', () => {
    const clips = [clip('h1')];
    expect(setClipShared(clips, 'missing', true)).toEqual({ clips });
  });

  it('leaves every other clip untouched', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a')];
    expect(setClipShared(clips, 'h2', true)).toEqual({ clips: [clip('h1', 'a'), clip('h2', 'a', 'Clip', true)] });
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
  const filled = (n: number, shared: boolean, categoryId = 'a') =>
    Array.from({ length: n }, (_, i) => clip(`${categoryId}${i}`, categoryId, 'Clip', shared));

  // The bulk arm: ONE call rewrites every clip in the category, which is what
  // keeps a "share all of these" click at one persist and one broadcast.
  it('activates every clip in the category in one write', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'b')];
    expect(setCategoryShared(clips, 'a', true)).toEqual({
      clips: [clip('h1', 'a', 'Clip', true), clip('h2', 'a', 'Clip', true), clip('h3', 'b')],
      skipped: 0,
    });
  });

  it('leaves other categories untouched', () => {
    const clips = [clip('h1', 'a', 'Clip', true), clip('h2', 'b', 'Clip', true)];
    expect(setCategoryShared(clips, 'a', false)).toEqual({
      clips: [clip('h1', 'a'), clip('h2', 'b', 'Clip', true)],
      skipped: 0,
    });
  });

  it('activates an arbitrary number of categories — only the clip total is capped', () => {
    const clips = [clip('h1', 'a', 'Clip', true), clip('h2', 'b', 'Clip', true), clip('h3', 'c')];
    expect(setCategoryShared(clips, 'c', true).clips).toEqual([
      clip('h1', 'a', 'Clip', true),
      clip('h2', 'b', 'Clip', true),
      clip('h3', 'c', 'Clip', true),
    ]);
  });

  // The whole point of the bulk arm filling rather than refusing: a category
  // bigger than the free space still activates as far as it can.
  it('FILLS to the cap in list order and reports what did not fit', () => {
    const clips = filled(MAX_ACTIVE_SOUNDBOARD_CLIPS + 3, false);
    const result = setCategoryShared(clips, 'a', true);
    expect(result.skipped).toBe(3);
    expect(result.clips.filter((c) => c.shared)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
    // In order: the first N fit, the tail is what gets skipped.
    expect(result.clips.map((c) => c.shared)).toEqual(
      clips.map((_, i) => i < MAX_ACTIVE_SOUNDBOARD_CLIPS),
    );
  });

  it('accounts for clips already active in OTHER categories when filling', () => {
    const clips = [...filled(MAX_ACTIVE_SOUNDBOARD_CLIPS - 2, true, 'b'), ...filled(5, false, 'a')];
    const result = setCategoryShared(clips, 'a', true);
    expect(result.skipped).toBe(3);
    expect(result.clips.filter((c) => c.shared)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  // A contract of the mutation, not of any UI path: the category button only
  // ever activates from fully-off. A naive count would still charge all 25 on
  // top of the 24 already active and refuse a call that costs one slot.
  it('charges only the clips that are not already active', () => {
    const clips = [...filled(MAX_ACTIVE_SOUNDBOARD_CLIPS - 1, true), clip('x', 'a', 'Clip', false)];
    const result = setCategoryShared(clips, 'a', true);
    expect(result.skipped).toBe(0);
    expect(result.clips.every((c) => c.shared)).toBe(true);
  });

  it('skips everything, changing nothing, when the library is already full', () => {
    const clips = [...filled(MAX_ACTIVE_SOUNDBOARD_CLIPS, true, 'b'), ...filled(2, false, 'a')];
    const result = setCategoryShared(clips, 'a', true);
    expect(result.skipped).toBe(2);
    expect(result.clips).toEqual(clips);
  });

  it('always allows deactivating, however many are active', () => {
    const result = setCategoryShared(filled(40, true), 'a', false);
    expect(result.skipped).toBe(0);
    expect(result.clips.some((c) => c.shared)).toBe(false);
  });

  it('is a no-op for a category with no clips', () => {
    const clips = [clip('h1', 'a')];
    expect(setCategoryShared(clips, 'empty', true)).toEqual({ clips, skipped: 0 });
  });

  it('deactivating Uncategorized works like any other category', () => {
    const clips = [clip('h1', UNCATEGORIZED_CATEGORY_ID, 'Clip', true)];
    expect(setCategoryShared(clips, UNCATEGORIZED_CATEGORY_ID, false)).toEqual({
      clips: [clip('h1')],
      skipped: 0,
    });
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
  const cats = () => [category('a'), category('b'), category('c')];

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

  // The seeded Uncategorized row is deliberately NOT pinned to position 0 —
  // otherwise a user could never put their main category on hotkey position 1.
  it('can move the seeded Uncategorized category', () => {
    const list = [category(UNCATEGORIZED_CATEGORY_ID), category('a')];
    expect(reorderCategory(list, UNCATEGORIZED_CATEGORY_ID, null).map((x) => x.id)).toEqual([
      'a',
      UNCATEGORIZED_CATEGORY_ID,
    ]);
  });
});

/**
 * The bank switch: swap the whole active set to one category in one mutation.
 * This is what the 25-clip cap pushes users into doing by hand, ~50 switches at
 * a time.
 */
describe('setCategoryExclusive', () => {
  const many = (n: number, categoryId: string, shared: boolean) =>
    Array.from({ length: n }, (_, i) => clip(`${categoryId}${i}`, categoryId, 'Clip', shared));

  it('activates the target and deactivates everything else', () => {
    const clips = [...many(2, 'a', true), ...many(2, 'b', false)];
    const { clips: next, skipped } = setCategoryExclusive(clips, 'b');
    expect(next.filter((c) => c.shared).map((c) => c.hash)).toEqual(['b0', 'b1']);
    expect(skipped).toBe(0);
  });

  /**
   * The ordering is the whole trick. setCategoryShared FILLS free slots, so
   * activating before clearing would find none free and report every clip as
   * skipped — a switch that silently empties the board.
   */
  it('clears a FULL board before filling, rather than reporting everything skipped', () => {
    const clips = [...many(25, 'a', true), ...many(25, 'b', false)];
    const { clips: next, skipped } = setCategoryExclusive(clips, 'b');
    expect(skipped).toBe(0);
    expect(next.filter((c) => c.shared)).toHaveLength(25);
    expect(next.filter((c) => c.shared).every((c) => c.categoryId === 'b')).toBe(true);
  });

  it('fills to the cap and reports the tail of an oversized bank', () => {
    const clips = [...many(25, 'a', true), ...many(30, 'b', false)];
    const { clips: next, skipped } = setCategoryExclusive(clips, 'b');
    expect(next.filter((c) => c.shared)).toHaveLength(25);
    expect(skipped).toBe(5);
  });

  it('switching to an empty category leaves nothing active', () => {
    const { clips: next, skipped } = setCategoryExclusive(many(3, 'a', true), 'empty');
    expect(next.some((c) => c.shared)).toBe(false);
    expect(skipped).toBe(0);
  });

  it('re-selecting the bank already active is a no-op in effect', () => {
    const clips = [...many(3, 'a', true), ...many(3, 'b', false)];
    const { clips: next } = setCategoryExclusive(clips, 'a');
    expect(next.filter((c) => c.shared).map((c) => c.hash)).toEqual(['a0', 'a1', 'a2']);
  });
});
