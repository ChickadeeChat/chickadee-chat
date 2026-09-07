import { describe, expect, it } from 'vitest';
import type { SoundboardCategory, SoundboardLibraryClip } from './protocol';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from './sanitize';
import {
  activeClips,
  activeCategoryId,
  categoryShareState,
  defaultSharedForCategory,
  deriveSharedClipMeta,
  remainingActiveSlots,
} from './soundboard';

function clip(
  hash: string,
  categoryId: string,
  shared = true,
  overrides: Partial<SoundboardLibraryClip> = {},
): SoundboardLibraryClip {
  return { hash, name: `clip-${hash}`, durationMs: 1000, sizeBytes: 1000, categoryId, shared, ...overrides };
}

function category(id: string, name = id): SoundboardCategory {
  return { id, name };
}

describe('activeClips', () => {
  const categories = [category('a'), category('b')];

  it('includes only shared clips', () => {
    const clips = [clip('1', 'a', true), clip('2', 'a', false)];
    expect(activeClips(clips, categories).map((c) => c.hash)).toEqual(['1']);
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
    const clips = [clip('a1', 'a'), clip('b1', 'b'), clip('a2', 'a'), clip('b2', 'b')];
    expect(activeClips(clips, categories).map((c) => c.hash)).toEqual(['a1', 'a2', 'b1', 'b2']);
  });

  it('follows CATEGORY order, so reordering categories reorders the result', () => {
    const clips = [clip('a1', 'a'), clip('b1', 'b')];
    expect(activeClips(clips, [category('a'), category('b')]).map((c) => c.hash)).toEqual(['a1', 'b1']);
    expect(activeClips(clips, [category('b'), category('a')]).map((c) => c.hash)).toEqual(['b1', 'a1']);
  });

  it('preserves clip order within a category', () => {
    const clips = [clip('x', 'a'), clip('y', 'a'), clip('z', 'a')];
    expect(activeClips(clips, [category('a')]).map((c) => c.hash)).toEqual(['x', 'y', 'z']);
  });

  // The category is order, not permission: a fully-inactive one contributes no
  // positions but its neighbours keep theirs, exactly as before the flag moved.
  it('skips a fully-inactive category without disturbing the order around it', () => {
    const cats = [category('a'), category('skip'), category('b')];
    const clips = [clip('s1', 'skip', false), clip('b1', 'b'), clip('a1', 'a')];
    expect(activeClips(clips, cats).map((c) => c.hash)).toEqual(['a1', 'b1']);
  });

  it('takes only the active clips out of a partially-active category', () => {
    const clips = [clip('a1', 'a', true), clip('a2', 'a', false), clip('a3', 'a', true)];
    expect(activeClips(clips, [category('a')]).map((c) => c.hash)).toEqual(['a1', 'a3']);
  });
});

describe('deriveSharedClipMeta', () => {
  it('carries the category display name onto each shared clip', () => {
    const categories = [category('a', 'Party Sounds')];
    const clips = [clip('1', 'a', true, { name: 'Air Horn', durationMs: 500, sizeBytes: 200 })];
    expect(deriveSharedClipMeta(clips, categories)).toEqual([
      { hash: '1', name: 'Air Horn', durationMs: 500, sizeBytes: 200, category: 'Party Sounds' },
    ]);
  });

  it('excludes inactive clips and clips in nonexistent categories', () => {
    const categories = [category('a', 'Party')];
    const clips = [clip('1', 'a', false), clip('2', 'missing', true)];
    expect(deriveSharedClipMeta(clips, categories)).toEqual([]);
  });

  it('advertises a clip icon so peers see the one its owner picked', () => {
    const clips = [clip('1', 'a', true, { icon: 'party-popper' })];
    expect(deriveSharedClipMeta(clips, [category('a', 'Party')])[0]).toMatchObject({ icon: 'party-popper' });
  });

  it('omits the icon key entirely for a clip with none', () => {
    // Must match what a pre-icon client sends, so the two shapes can't diverge.
    expect(deriveSharedClipMeta([clip('1', 'a')], [category('a', 'Party')])[0]).not.toHaveProperty('icon');
  });

  it('advertises a clip colour so peers see the tile its owner coloured', () => {
    const clips = [clip('1', 'a', true, { color: '#8b5cf6' })];
    expect(deriveSharedClipMeta(clips, [category('a', 'Party')])[0]).toMatchObject({ color: '#8b5cf6' });
  });

  it('omits the colour key entirely for a clip with none', () => {
    expect(deriveSharedClipMeta([clip('1', 'a')], [category('a', 'Party')])[0]).not.toHaveProperty('color');
  });
});

describe('remainingActiveSlots', () => {
  it('counts the free slots under the cap', () => {
    const clips = Array.from({ length: 4 }, (_, i) => clip(String(i), 'a', i < 3));
    expect(remainingActiveSlots(clips)).toBe(MAX_ACTIVE_SOUNDBOARD_CLIPS - 3);
  });

  it('is the whole cap for a library with nothing active', () => {
    expect(remainingActiveSlots([])).toBe(MAX_ACTIVE_SOUNDBOARD_CLIPS);
    expect(remainingActiveSlots([clip('1', 'a', false)])).toBe(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('is 0 exactly at the cap', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a'));
    expect(remainingActiveSlots(clips)).toBe(0);
  });

  // A manifest from a peer-era build, or a hand-edited one, could exceed it;
  // a negative slot count would read as "room for -3 more" everywhere upstream.
  it('never goes negative when a library is somehow over the cap', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS + 5 }, (_, i) => clip(String(i), 'a'));
    expect(remainingActiveSlots(clips)).toBe(0);
  });

  it('ignores which category the active clips are in', () => {
    const clips = [clip('1', 'a'), clip('2', 'b'), clip('3', 'c', false)];
    expect(remainingActiveSlots(clips)).toBe(MAX_ACTIVE_SOUNDBOARD_CLIPS - 2);
  });
});

describe('categoryShareState', () => {
  it('reports empty for a category with no clips', () => {
    expect(categoryShareState([clip('1', 'other')], 'a')).toBe('empty');
  });

  it('reports none when every clip is inactive', () => {
    expect(categoryShareState([clip('1', 'a', false), clip('2', 'a', false)], 'a')).toBe('none');
  });

  it('reports all when every clip is active', () => {
    expect(categoryShareState([clip('1', 'a', true), clip('2', 'a', true)], 'a')).toBe('all');
  });

  it('reports partial for a mix', () => {
    expect(categoryShareState([clip('1', 'a', true), clip('2', 'a', false)], 'a')).toBe('partial');
  });

  it('ignores clips in other categories', () => {
    expect(categoryShareState([clip('1', 'a', true), clip('2', 'b', false)], 'a')).toBe('all');
  });
});

describe('defaultSharedForCategory', () => {
  it('is active for an empty category, so a first-ever sound just works', () => {
    expect(defaultSharedForCategory([], 'a')).toBe(true);
  });

  it('is active when the category already shares something', () => {
    expect(defaultSharedForCategory([clip('1', 'a', true), clip('2', 'a', false)], 'a')).toBe(true);
  });

  it('is INACTIVE for a category the user has switched entirely off', () => {
    expect(defaultSharedForCategory([clip('1', 'a', false)], 'a')).toBe(false);
  });
});

/** What the panel's bank chips render as selected. Derived, never stored. */
describe('activeCategoryId', () => {
  it('names the category every active clip belongs to', () => {
    const clips = [clip('1', 'a', true), clip('2', 'a', true), clip('3', 'b', false)];
    expect(activeCategoryId(clips)).toBe('a');
  });

  /**
   * The case that rules out `categoryShareState === 'all'`: a 30-clip bank that
   * filled the 25 slots reads 'partial' and is still exactly the bank in use.
   */
  it('names a bank that only PARTLY fit under the cap', () => {
    const clips = [clip('1', 'a', true), clip('2', 'a', true), clip('3', 'a', false)];
    expect(activeCategoryId(clips)).toBe('a');
    expect(categoryShareState(clips, 'a')).toBe('partial');
  });

  it('is null for a hand-curated set spanning categories', () => {
    expect(activeCategoryId([clip('1', 'a', true), clip('2', 'b', true)])).toBeNull();
  });

  it('is null when nothing is active at all', () => {
    expect(activeCategoryId([clip('1', 'a', false)])).toBeNull();
    expect(activeCategoryId([])).toBeNull();
  });
});
