import { describe, expect, it } from 'vitest';
import type { SoundboardCategory, SoundboardLibraryClip } from './protocol';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from './sanitize';
import {
  activeClips,
  canMoveClipToCategory,
  canShareCategory,
  computeSoundboardStats,
  deriveSharedClipMeta,
  sharedCategoryIds,
} from './soundboard';

function clip(hash: string, categoryId: string, overrides: Partial<SoundboardLibraryClip> = {}): SoundboardLibraryClip {
  return { hash, name: `clip-${hash}`, durationMs: 1000, sizeBytes: 1000, categoryId, ...overrides };
}

function category(id: string, shared: boolean, name = id): SoundboardCategory {
  return { id, name, shared };
}

describe('sharedCategoryIds', () => {
  it('returns only shared category ids', () => {
    const categories = [category('a', true), category('b', false), category('c', true)];
    expect(sharedCategoryIds(categories)).toEqual(new Set(['a', 'c']));
  });

  it('returns an empty set when nothing is shared', () => {
    expect(sharedCategoryIds([category('a', false)])).toEqual(new Set());
  });
});

describe('activeClips', () => {
  const categories = [category('shared1', true), category('unshared', false)];

  it('includes only clips in a shared category', () => {
    const clips = [clip('1', 'shared1'), clip('2', 'unshared')];
    expect(activeClips(clips, categories).map((c) => c.hash)).toEqual(['1']);
  });

  it('excludes clips in an unshared category', () => {
    expect(activeClips([clip('1', 'unshared')], categories)).toEqual([]);
  });

  it('excludes clips whose category no longer exists', () => {
    expect(activeClips([clip('1', 'missing')], categories)).toEqual([]);
  });

  it('returns [] for an empty library', () => {
    expect(activeClips([], categories)).toEqual([]);
  });

  // Ordering is contractual: positional trigger bindings index into this list,
  // so it must match what the sounds manager renders (category order, then
  // clip order within a category) rather than raw global-array order.
  it('groups by category even when the global clip array interleaves them', () => {
    const cats = [category('a', true), category('b', true)];
    const clips = [clip('a1', 'a'), clip('b1', 'b'), clip('a2', 'a'), clip('b2', 'b')];
    expect(activeClips(clips, cats).map((c) => c.hash)).toEqual(['a1', 'a2', 'b1', 'b2']);
  });

  it('follows CATEGORY order, so reordering categories reorders the result', () => {
    const clips = [clip('a1', 'a'), clip('b1', 'b')];
    expect(activeClips(clips, [category('a', true), category('b', true)]).map((c) => c.hash)).toEqual(['a1', 'b1']);
    expect(activeClips(clips, [category('b', true), category('a', true)]).map((c) => c.hash)).toEqual(['b1', 'a1']);
  });

  it('preserves clip order within a category', () => {
    const cats = [category('a', true)];
    const clips = [clip('x', 'a'), clip('y', 'a'), clip('z', 'a')];
    expect(activeClips(clips, cats).map((c) => c.hash)).toEqual(['x', 'y', 'z']);
  });

  it('skips an unshared category entirely when computing order', () => {
    const cats = [category('a', true), category('skip', false), category('b', true)];
    const clips = [clip('s1', 'skip'), clip('b1', 'b'), clip('a1', 'a')];
    expect(activeClips(clips, cats).map((c) => c.hash)).toEqual(['a1', 'b1']);
  });
});

describe('computeSoundboardStats', () => {
  it('counts active clips and shared categories independently', () => {
    const categories = [category('a', true), category('b', true), category('c', false)];
    const clips = [clip('1', 'a'), clip('2', 'a'), clip('3', 'b'), clip('4', 'c')];
    expect(computeSoundboardStats(clips, categories)).toEqual({ activeClipCount: 3, sharedCategoryCount: 2 });
  });

  it('returns zeros for an empty library', () => {
    expect(computeSoundboardStats([], [])).toEqual({ activeClipCount: 0, sharedCategoryCount: 0 });
  });
});

describe('deriveSharedClipMeta', () => {
  it('carries the category display name onto each shared clip', () => {
    const categories = [category('a', true, 'Party Sounds')];
    const clips = [clip('1', 'a', { name: 'Air Horn', durationMs: 500, sizeBytes: 200 })];
    expect(deriveSharedClipMeta(clips, categories)).toEqual([
      { hash: '1', name: 'Air Horn', durationMs: 500, sizeBytes: 200, category: 'Party Sounds' },
    ]);
  });

  it('excludes clips in unshared or nonexistent categories', () => {
    const categories = [category('unshared', false, 'Unshared')];
    const clips = [clip('1', 'unshared'), clip('2', 'missing')];
    expect(deriveSharedClipMeta(clips, categories)).toEqual([]);
  });

  it('advertises a clip icon so peers see the one its owner picked', () => {
    const categories = [category('a', true, 'Party')];
    const clips = [clip('1', 'a', { icon: 'party-popper' })];
    expect(deriveSharedClipMeta(clips, categories)[0]).toMatchObject({ icon: 'party-popper' });
  });

  it('omits the icon key entirely for a clip with none', () => {
    // Must match what a pre-icon client sends, so the two shapes can't diverge.
    const categories = [category('a', true, 'Party')];
    expect(deriveSharedClipMeta([clip('1', 'a')], categories)[0]).not.toHaveProperty('icon');
  });

  it('advertises a clip colour so peers see the tile its owner coloured', () => {
    const categories = [category('a', true, 'Party')];
    const clips = [clip('1', 'a', { color: '#8b5cf6' })];
    expect(deriveSharedClipMeta(clips, categories)[0]).toMatchObject({ color: '#8b5cf6' });
  });

  it('omits the colour key entirely for a clip with none', () => {
    const categories = [category('a', true, 'Party')];
    expect(deriveSharedClipMeta([clip('1', 'a')], categories)[0]).not.toHaveProperty('color');
  });
});

describe('canShareCategory', () => {
  it('allows sharing when under the active-clip cap', () => {
    const categories = [category('a', false)];
    expect(canShareCategory([clip('1', 'a')], categories, 'a')).toEqual({ ok: true });
  });

  it('is a no-op success for an already-shared category', () => {
    const categories = [category('a', true)];
    expect(canShareCategory([], categories, 'a')).toEqual({ ok: true });
  });

  it('is a no-op success for a nonexistent category id', () => {
    expect(canShareCategory([], [], 'missing')).toEqual({ ok: true });
  });

  it('allows an arbitrary number of shared categories — only the clip total is capped', () => {
    // Categories are local organization; peers see one flat list per owner, so
    // how many categories it was assembled from is nobody else's business.
    const categories = Array.from({ length: 8 }, (_, i) => category(`c${i}`, i < 7));
    const clips = Array.from({ length: 8 }, (_, i) => clip(String(i), `c${i}`));
    expect(canShareCategory(clips, categories, 'c7')).toEqual({ ok: true });
  });

  it('rejects when the category itself would push active clips over the cap', () => {
    const categories = [category('a', false)];
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS + 1 }, (_, i) => clip(String(i), 'a'));
    expect(canShareCategory(clips, categories, 'a')).toEqual({ ok: false, reason: 'too-many-active-clips' });
  });

  it('accepts exactly at the active-clip boundary (MAX_ACTIVE_SOUNDBOARD_CLIPS)', () => {
    const categories = [category('a', false)];
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a'));
    expect(canShareCategory(clips, categories, 'a')).toEqual({ ok: true });
  });

  it('rejects when combined with an already-shared category it would exceed the cap', () => {
    const categories = [category('a', true), category('b', false)];
    const clips = [
      ...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS - 4 }, (_, i) => clip(`a${i}`, 'a')),
      ...Array.from({ length: 5 }, (_, i) => clip(`b${i}`, 'b')),
    ];
    expect(canShareCategory(clips, categories, 'b')).toEqual({ ok: false, reason: 'too-many-active-clips' });
  });
});

describe('canMoveClipToCategory', () => {
  it('always allows moving into an unshared category', () => {
    const categories = [category('a', false), category('b', false)];
    expect(canMoveClipToCategory([clip('1', 'b')], categories, '1', 'a')).toEqual({ ok: true });
  });

  it('allows moving into a shared category under the cap', () => {
    const categories = [category('a', true), category('u', false)];
    const clips = [...Array.from({ length: 5 }, (_, i) => clip(`a${i}`, 'a')), clip('x', 'u')];
    expect(canMoveClipToCategory(clips, categories, 'x', 'a')).toEqual({ ok: true });
  });

  it('rejects moving into a shared category at capacity', () => {
    const categories = [category('a', true), category('u', false)];
    const clips = [...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(`a${i}`, 'a')), clip('x', 'u')];
    expect(canMoveClipToCategory(clips, categories, 'x', 'a')).toEqual({ ok: false, reason: 'too-many-active-clips' });
  });

  it('is a no-op success when the clip is already in the destination category', () => {
    const categories = [category('a', true)];
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a'));
    expect(canMoveClipToCategory(clips, categories, '0', 'a')).toEqual({ ok: true });
  });

  it('is a no-op success for a nonexistent destination category', () => {
    expect(canMoveClipToCategory([clip('1', 'a')], [category('a', false)], '1', 'missing')).toEqual({ ok: true });
  });

  it('allows a brand-new (not-yet-added) hash into a shared category under the cap', () => {
    const categories = [category('a', true)];
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS - 1 }, (_, i) => clip(String(i), 'a'));
    expect(canMoveClipToCategory(clips, categories, 'new', 'a')).toEqual({ ok: true });
  });

  it('rejects a brand-new (not-yet-added) hash into a shared category at capacity', () => {
    const categories = [category('a', true)];
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a'));
    expect(canMoveClipToCategory(clips, categories, 'new', 'a')).toEqual({ ok: false, reason: 'too-many-active-clips' });
  });
});
