import { describe, expect, it } from 'vitest';
import type { SoundboardCategory, SoundboardLibraryClip } from './protocol';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from './sanitize';
import {
  activeClips,
  canActivate,
  categoryShareState,
  defaultSharedForCategory,
  deriveSharedClipMeta,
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

describe('canActivate', () => {
  it('allows activating one clip when under the cap', () => {
    expect(canActivate([clip('1', 'a', false)], ['1'])).toEqual({ ok: true });
  });

  it('is a no-op success for a clip that is already active', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a'));
    expect(canActivate(clips, ['0'])).toEqual({ ok: true });
  });

  it('charges a hash the library has never seen, so it doubles as the ingest gate', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a'));
    expect(canActivate(clips, ['brand-new'])).toEqual({ ok: false, reason: 'too-many-active-clips', over: 1 });
  });

  it('accepts exactly at the boundary (MAX_ACTIVE_SOUNDBOARD_CLIPS)', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(String(i), 'a', false));
    expect(canActivate(clips, clips.map((c) => c.hash))).toEqual({ ok: true });
  });

  it('reports the overage so the UI can name what to remove', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS + 3 }, (_, i) => clip(String(i), 'a', false));
    expect(canActivate(clips, clips.map((c) => c.hash))).toEqual({
      ok: false,
      reason: 'too-many-active-clips',
      over: 3,
    });
  });

  it('counts only the not-yet-active members of a bulk flip', () => {
    // A category half of whose clips are already live costs only the rest —
    // otherwise "Partial -> Active" would be blocked by its own clips.
    const clips = [
      ...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS - 2 }, (_, i) => clip(`on${i}`, 'a', true)),
      clip('off1', 'a', false),
      clip('off2', 'a', false),
    ];
    expect(canActivate(clips, clips.map((c) => c.hash))).toEqual({ ok: true });
  });

  it('ignores duplicate hashes in the request', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS - 1 }, (_, i) => clip(String(i), 'a'));
    expect(canActivate([...clips, clip('x', 'a', false)], ['x', 'x', 'x'])).toEqual({ ok: true });
  });

  it('allows an arbitrary number of categories — only the clip total is capped', () => {
    // Categories are local organization; peers see one flat list per owner, so
    // how many categories it was assembled from is nobody else's business.
    const clips = Array.from({ length: 8 }, (_, i) => clip(String(i), `c${i}`, false));
    expect(canActivate(clips, clips.map((c) => c.hash))).toEqual({ ok: true });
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
