import { describe, expect, it } from 'vitest';
import type { SoundboardGroup, SoundboardLibraryClip } from './protocol';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from './soundboardSanitize';
import {
  MIN_SOUNDBOARD_TRIM_MS,
  SOUNDBOARD_TRIM_FADE_MS,
  activeClips,
  clipTileColor,
  groupShareState,
  defaultSharedForGroup,
  deriveSharedClipMeta,
  isStoredTrim,
  normalizeClipTrim,
  remainingActiveSlots,
  trimEdgeFades,
} from './soundboard';

function clip(
  hash: string,
  groupId: string,
  shared = true,
  overrides: Partial<SoundboardLibraryClip> = {},
): SoundboardLibraryClip {
  return { hash, name: `clip-${hash}`, durationMs: 1000, sizeBytes: 1000, groupId, shared, ...overrides };
}

function group(id: string, name = id): SoundboardGroup {
  return { id, name };
}

describe('activeClips', () => {
  const groups = [group('a'), group('b')];

  it('includes only shared clips', () => {
    const clips = [clip('1', 'a', true), clip('2', 'a', false)];
    expect(activeClips(clips, groups).map((c) => c.hash)).toEqual(['1']);
  });

  it('excludes clips whose group no longer exists', () => {
    expect(activeClips([clip('1', 'missing')], groups)).toEqual([]);
  });

  it('returns [] for an empty library', () => {
    expect(activeClips([], groups)).toEqual([]);
  });

  // Ordering is contractual: positional trigger bindings index into this list,
  // so it must match what the sounds manager renders (group order, then
  // clip order within a group) rather than raw global-array order.
  it('groups by group even when the global clip array interleaves them', () => {
    const clips = [clip('a1', 'a'), clip('b1', 'b'), clip('a2', 'a'), clip('b2', 'b')];
    expect(activeClips(clips, groups).map((c) => c.hash)).toEqual(['a1', 'a2', 'b1', 'b2']);
  });

  it('follows GROUP order, so reordering groups reorders the result', () => {
    const clips = [clip('a1', 'a'), clip('b1', 'b')];
    expect(activeClips(clips, [group('a'), group('b')]).map((c) => c.hash)).toEqual(['a1', 'b1']);
    expect(activeClips(clips, [group('b'), group('a')]).map((c) => c.hash)).toEqual(['b1', 'a1']);
  });

  it('preserves clip order within a group', () => {
    const clips = [clip('x', 'a'), clip('y', 'a'), clip('z', 'a')];
    expect(activeClips(clips, [group('a')]).map((c) => c.hash)).toEqual(['x', 'y', 'z']);
  });

  // The group is order, not permission: a fully-inactive one contributes no
  // positions but its neighbours keep theirs, exactly as before the flag moved.
  it('skips a fully-inactive group without disturbing the order around it', () => {
    const cats = [group('a'), group('skip'), group('b')];
    const clips = [clip('s1', 'skip', false), clip('b1', 'b'), clip('a1', 'a')];
    expect(activeClips(clips, cats).map((c) => c.hash)).toEqual(['a1', 'b1']);
  });

  it('takes only the active clips out of a partially-active group', () => {
    const clips = [clip('a1', 'a', true), clip('a2', 'a', false), clip('a3', 'a', true)];
    expect(activeClips(clips, [group('a')]).map((c) => c.hash)).toEqual(['a1', 'a3']);
  });
});

describe('clipTileColor', () => {
  it('uses the clip colour in clip mode, none when unset or blank', () => {
    expect(clipTileColor({ color: '#8b5cf6' }, 0, null)).toBe('#8b5cf6');
    expect(clipTileColor({ color: '#8b5cf6' }, undefined, undefined)).toBe('#8b5cf6');
    expect(clipTileColor({}, 0, null)).toBeUndefined();
    expect(clipTileColor({ color: '' }, 0, null)).toBeUndefined();
  });

  it('uses the position colour in position mode, none for a blank entry', () => {
    expect(clipTileColor({ color: '#8b5cf6' }, 1, ['#111111', '#ff6700'])).toBe('#ff6700');
    expect(clipTileColor({ color: '#8b5cf6' }, 0, [''])).toBeUndefined();
  });

  it('gives a clip with no position none in position mode, whatever its own colour', () => {
    expect(clipTileColor({ color: '#8b5cf6' }, undefined, ['#ff6700'])).toBeUndefined();
  });
});

describe('deriveSharedClipMeta', () => {
  it('carries the group display name onto each shared clip', () => {
    const groups = [group('a', 'Party Sounds')];
    const clips = [clip('1', 'a', true, { name: 'Air Horn', durationMs: 500, sizeBytes: 200 })];
    expect(deriveSharedClipMeta(clips, groups)).toEqual([
      { hash: '1', name: 'Air Horn', durationMs: 500, sizeBytes: 200, group: 'Party Sounds' },
    ]);
  });

  it('excludes inactive clips and clips in nonexistent groups', () => {
    const groups = [group('a', 'Party')];
    const clips = [clip('1', 'a', false), clip('2', 'missing', true)];
    expect(deriveSharedClipMeta(clips, groups)).toEqual([]);
  });

  it('advertises a clip icon so peers see the one its owner picked', () => {
    const clips = [clip('1', 'a', true, { icon: 'party-popper' })];
    expect(deriveSharedClipMeta(clips, [group('a', 'Party')])[0]).toMatchObject({ icon: 'party-popper' });
  });

  it('omits the icon key entirely for a clip with none', () => {
    // Must match the shape the server's sanitizer relays, so the two can't diverge.
    expect(deriveSharedClipMeta([clip('1', 'a')], [group('a', 'Party')])[0]).not.toHaveProperty('icon');
  });

  it('advertises a clip colour so peers see the tile its owner coloured', () => {
    const clips = [clip('1', 'a', true, { color: '#8b5cf6' })];
    expect(deriveSharedClipMeta(clips, [group('a', 'Party')])[0]).toMatchObject({ color: '#8b5cf6' });
  });

  it('omits the colour key entirely for a clip with none', () => {
    expect(deriveSharedClipMeta([clip('1', 'a')], [group('a', 'Party')])[0]).not.toHaveProperty('color');
  });

  it('advertises the POSITION colour in place of the clip colour', () => {
    const clips = [clip('1', 'a', true, { color: '#8b5cf6' })];
    expect(deriveSharedClipMeta(clips, [group('a', 'Party')], ['#ff6700'])[0]).toMatchObject({ color: '#ff6700' });
  });

  // The mode-not-override proof: an uncoloured position must SUPPRESS a clip colour,
  // not fall back to it, or a launchpad layout is silently polluted by the library.
  it('omits the colour entirely for an uncoloured position, even when the clip has one', () => {
    const clips = [clip('1', 'a', true, { color: '#8b5cf6' })];
    expect(deriveSharedClipMeta(clips, [group('a', 'Party')], [''])[0]).not.toHaveProperty('color');
  });

  // The whole point of binding colour to the pad: reorder the clips and the
  // colours stay where they are.
  it('follows the POSITION, not the clip', () => {
    const groups = [group('a', 'Party')];
    const colors = ['#ff6700', '#14a38f'];
    const forward = deriveSharedClipMeta([clip('1', 'a'), clip('2', 'a')], groups, colors);
    const swapped = deriveSharedClipMeta([clip('2', 'a'), clip('1', 'a')], groups, colors);
    expect(forward.map((c) => [c.hash, c.color])).toEqual([['1', '#ff6700'], ['2', '#14a38f']]);
    expect(swapped.map((c) => [c.hash, c.color])).toEqual([['2', '#ff6700'], ['1', '#14a38f']]);
  });

  it('gives no colour to a clip past the end of the position list', () => {
    const clips = [clip('1', 'a'), clip('2', 'a')];
    expect(deriveSharedClipMeta(clips, [group('a', 'Party')], ['#ff6700'])[1]).not.toHaveProperty('color');
  });

  // The original's hash is a local cache file and nothing a peer can use.
  it('never advertises a trim', () => {
    const trim = { startMs: 0, endMs: 500, original: { hash: 'o', durationMs: 1000, sizeBytes: 2000 } };
    expect(deriveSharedClipMeta([clip('1', 'a', true, { trim })], [group('a', 'Party')])[0]).not.toHaveProperty('trim');
  });
});

describe('normalizeClipTrim', () => {
  it('rounds to integer ms and clamps into the clip', () => {
    expect(normalizeClipTrim({ startMs: 1000.4, endMs: 6000.6 }, 10_000)).toEqual({ startMs: 1000, endMs: 6001 });
    expect(normalizeClipTrim({ startMs: -50, endMs: 6000 }, 10_000)).toEqual({ startMs: 0, endMs: 6000 });
    expect(normalizeClipTrim({ startMs: 2000, endMs: 99_999 }, 10_000)).toEqual({ startMs: 2000, endMs: 10_000 });
  });

  // Selecting everything is a restore, never a re-encode of the whole clip.
  it('reports the whole clip as full rather than as a trim', () => {
    expect(normalizeClipTrim({ startMs: 0, endMs: 10_000 }, 10_000)).toBe('full');
    expect(normalizeClipTrim({ startMs: -1, endMs: 12_000 }, 10_000)).toBe('full');
  });

  it('refuses a selection shorter than the minimum', () => {
    expect(normalizeClipTrim({ startMs: 1000, endMs: 1000 + MIN_SOUNDBOARD_TRIM_MS - 1 }, 10_000)).toBeNull();
    expect(normalizeClipTrim({ startMs: 1000, endMs: 1000 + MIN_SOUNDBOARD_TRIM_MS }, 10_000)).toEqual({
      startMs: 1000,
      endMs: 1000 + MIN_SOUNDBOARD_TRIM_MS,
    });
  });

  it('refuses an inverted range', () => {
    expect(normalizeClipTrim({ startMs: 6000, endMs: 1000 }, 10_000)).toBeNull();
  });

  it('refuses garbage', () => {
    for (const bad of [null, undefined, 'x', 42, {}, { startMs: 0 }, { startMs: '0', endMs: '5000' }, { startMs: NaN, endMs: 5000 }]) {
      expect(normalizeClipTrim(bad, 10_000)).toBeNull();
    }
    expect(normalizeClipTrim({ startMs: 0, endMs: 500 }, 0)).toBeNull();
    expect(normalizeClipTrim({ startMs: 0, endMs: 500 }, NaN)).toBeNull();
  });
});

describe('isStoredTrim', () => {
  const trim = { startMs: 1000, endMs: 6000, original: { hash: 'o', durationMs: 10_000, sizeBytes: 2000 } };

  it('matches the full range only on an untrimmed clip', () => {
    expect(isStoredTrim({}, 'full')).toBe(true);
    expect(isStoredTrim({ trim }, 'full')).toBe(false);
  });

  it('matches exactly the stored range', () => {
    expect(isStoredTrim({ trim }, { startMs: 1000, endMs: 6000 })).toBe(true);
    expect(isStoredTrim({ trim }, { startMs: 1000, endMs: 6001 })).toBe(false);
    expect(isStoredTrim({}, { startMs: 1000, endMs: 6000 })).toBe(false);
  });
});

describe('trimEdgeFades', () => {
  it('fades only the edges the cut moved', () => {
    const fade = SOUNDBOARD_TRIM_FADE_MS;
    expect(trimEdgeFades({ startMs: 0, endMs: 6000 }, 10_000)).toEqual({ fadeInMs: 0, fadeOutMs: fade });
    expect(trimEdgeFades({ startMs: 1000, endMs: 10_000 }, 10_000)).toEqual({ fadeInMs: fade, fadeOutMs: 0 });
    expect(trimEdgeFades({ startMs: 1000, endMs: 6000 }, 10_000)).toEqual({ fadeInMs: fade, fadeOutMs: fade });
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

  it('ignores which group the active clips are in', () => {
    const clips = [clip('1', 'a'), clip('2', 'b'), clip('3', 'c', false)];
    expect(remainingActiveSlots(clips)).toBe(MAX_ACTIVE_SOUNDBOARD_CLIPS - 2);
  });
});

describe('groupShareState', () => {
  it('reports empty for a group with no clips', () => {
    expect(groupShareState([clip('1', 'other')], 'a')).toBe('empty');
  });

  it('reports none when every clip is inactive', () => {
    expect(groupShareState([clip('1', 'a', false), clip('2', 'a', false)], 'a')).toBe('none');
  });

  it('reports all when every clip is active', () => {
    expect(groupShareState([clip('1', 'a', true), clip('2', 'a', true)], 'a')).toBe('all');
  });

  it('reports partial for a mix', () => {
    expect(groupShareState([clip('1', 'a', true), clip('2', 'a', false)], 'a')).toBe('partial');
  });

  it('ignores clips in other groups', () => {
    expect(groupShareState([clip('1', 'a', true), clip('2', 'b', false)], 'a')).toBe('all');
  });
});

describe('defaultSharedForGroup', () => {
  it('is active for an empty group, so a first-ever sound just works', () => {
    expect(defaultSharedForGroup([], 'a')).toBe(true);
  });

  it('is active when the group already shares something', () => {
    expect(defaultSharedForGroup([clip('1', 'a', true), clip('2', 'a', false)], 'a')).toBe(true);
  });

  it('is INACTIVE for a group the user has switched entirely off', () => {
    expect(defaultSharedForGroup([clip('1', 'a', false)], 'a')).toBe(false);
  });
});
