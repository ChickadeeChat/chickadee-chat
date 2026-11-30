import { describe, expect, it } from 'vitest';
import type { SoundboardGroup, SoundboardLibrary, SoundboardLibraryClip } from '@chickadee/shared';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_PERSON_LIST,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  MAX_SOUNDBOARD_GROUPS_TOTAL,
  UNGROUPED_GROUP_ID,
} from '@chickadee/shared';
import {
  MAX_SYNCED_CACHE_BYTES,
  addIngestedClip,
  addManifestClip,
  applyClipTrim,
  applyLibraryEdit,
  applyTrimResult,
  clipFileHashes,
  createGroup,
  deleteGroup,
  deriveClipName,
  defaultGroups,
  makeRoomForGroup,
  moveClipToGroup,
  normalizeGroupEntry,
  normalizeManifestEntry,
  normalizeManifestFile,
  parseExportRequest,
  parseLibraryEdit,
  planClipExport,
  reconcileMissingFiles,
  reconcileOrphanGroups,
  reorderGroup,
  renameGroup,
  renameClip,
  setGroupShared,
  setClipColor,
  setClipIcon,
  setClipShared,
  unreferencedHashes,
} from './soundboardLibraryLogic';

const clip = (
  hash: string,
  groupId: string = UNGROUPED_GROUP_ID,
  name = 'Clip',
  shared = false,
): SoundboardLibraryClip => ({
  hash,
  name,
  durationMs: 1000,
  sizeBytes: 80_000,
  groupId,
  shared,
});

const ingested = (hash: string, name = 'Clip') => ({ hash, name, durationMs: 1000, sizeBytes: 80_000 });

const group = (id: string, name = id): SoundboardGroup => ({ id, name });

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
  // that routinely overruns the cap.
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
  const base = { hash: 'h1', name: 'Clip', durationMs: 1000, sizeBytes: 80_000, groupId: 'cat1', shared: false };

  it('accepts a well-formed entry with a string groupId', () => {
    expect(normalizeManifestEntry(base)).toEqual(base);
  });

  it('preserves an explicit shared flag', () => {
    expect(normalizeManifestEntry({ ...base, shared: true })).toEqual({ ...base, shared: true });
  });

  // Load writes back whatever normalizing changed, so dropping it would forget every parked set on restart.
  it('keeps a parked group on an inactive entry only', () => {
    expect(normalizeManifestEntry({ ...base, parkedIn: 'cat1' })).toEqual({ ...base, parkedIn: 'cat1' });
    expect(normalizeManifestEntry({ ...base, shared: true, parkedIn: 'cat1' })).toEqual({ ...base, shared: true });
    expect(normalizeManifestEntry({ ...base, parkedIn: 7 })).toEqual(base);
  });

  it('rejects entries missing required fields or with wrong types', () => {
    expect(normalizeManifestEntry(null)).toBeNull();
    expect(normalizeManifestEntry({ ...base, hash: 5 })).toBeNull();
    expect(normalizeManifestEntry({ name: 'Clip', durationMs: 1000, sizeBytes: 80_000, groupId: 'cat1' })).toBeNull();
    expect(normalizeManifestEntry({ ...base, durationMs: '1000' })).toBeNull();
  });

  it('treats a non-boolean shared as inactive rather than dropping the clip', () => {
    expect(normalizeManifestEntry({ ...base, shared: 'yes' })).toEqual({ ...base, shared: false });
  });

  it('defaults a missing shared flag to inactive', () => {
    const { shared: _shared, ...noFlag } = base;
    expect(normalizeManifestEntry(noFlag)).toEqual({ ...base, shared: false });
  });

  it('rejects a pre-group (old-shape) entry missing groupId: the intended drop-on-load behavior, no migration', () => {
    const { groupId: _groupId, ...oldShape } = base;
    expect(normalizeManifestEntry(oldShape)).toBeNull();
  });

  it('rejects a non-string groupId', () => {
    expect(normalizeManifestEntry({ ...base, groupId: 5 })).toBeNull();
    expect(normalizeManifestEntry({ ...base, groupId: null })).toBeNull();
  });


  it('preserves a valid icon', () => {
    expect(normalizeManifestEntry({ ...base, icon: 'bell' })).toEqual({ ...base, icon: 'bell' });
  });

  it('leaves the icon key absent for an entry with no icon', () => {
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

describe('defaultGroups', () => {
  // A first-run seed, deliberately NOT re-applied on load: zero groups is a
  // legal state, and re-seeding would resurrect one the user had just deleted.
  it('is a single Ungrouped group', () => {
    expect(defaultGroups()).toEqual([{ id: UNGROUPED_GROUP_ID, name: 'Ungrouped' }]);
  });

  it('returns a fresh array each call, so callers can mutate their own copy', () => {
    expect(defaultGroups()).not.toBe(defaultGroups());
  });
});

describe('normalizeGroupEntry', () => {
  it('accepts a well-formed entry', () => {
    expect(normalizeGroupEntry({ id: 'c1', name: 'Party' })).toEqual({ id: 'c1', name: 'Party' });
  });

  it('rejects entries missing required fields or with wrong types', () => {
    expect(normalizeGroupEntry(null)).toBeNull();
    expect(normalizeGroupEntry({ id: 'c1' })).toBeNull();
    expect(normalizeGroupEntry({ name: 'Party' })).toBeNull();
    expect(normalizeGroupEntry({ id: 5, name: 'Party' })).toBeNull();
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(normalizeGroupEntry({ id: 'c1', name: '' })).toBeNull();
    expect(normalizeGroupEntry({ id: 'c1', name: '   ' })).toBeNull();
  });

  it('trims and clamps an over-long name', () => {
    const entry = normalizeGroupEntry({ id: 'c1', name: `  ${'x'.repeat(500)}  ` });
    expect(entry).not.toBeNull();
    expect(entry!.name.length).toBeLessThanOrEqual(40);
  });
});

describe('reconcileOrphanGroups', () => {
  // The FIRST group, not the reserved id, which the user may have deleted.
  it('resets a clip referencing a group that no longer exists to the first one', () => {
    const clips = [clip('h1', 'gone'), clip('h2', 'kept')];
    const cats = [group('kept'), group(UNGROUPED_GROUP_ID)];
    expect(reconcileOrphanGroups(clips, cats)).toEqual([clip('h1', 'kept'), clip('h2', 'kept')]);
  });

  it('falls back to the first group even when the reserved one is absent', () => {
    const cats = [group('party'), group('rare')];
    expect(reconcileOrphanGroups([clip('h1', 'gone')], cats)).toEqual([clip('h1', 'party')]);
  });

  it('leaves valid references untouched', () => {
    const clips = [clip('h1', 'kept'), clip('h2', UNGROUPED_GROUP_ID)];
    const cats = [group('kept'), group(UNGROUPED_GROUP_ID)];
    expect(reconcileOrphanGroups(clips, cats)).toEqual(clips);
  });
});

describe('addManifestClip', () => {
  it('adds a new entry, defaulting to Ungrouped', () => {
    const { manifest, changed } = addManifestClip([], ingested('h1'));
    expect(changed).toBe(true);
    expect(manifest).toEqual([clip('h1')]);
  });

  it('lands in a specific group when given one (e.g. that group\'s own Add Sound button)', () => {
    const { manifest, changed } = addManifestClip([], ingested('h1'), MAX_LOCAL_CAP, 'cat1');
    expect(changed).toBe(true);
    expect(manifest).toEqual([clip('h1', 'cat1')]);
  });

  it('carries the caller\'s shared decision onto the new entry', () => {
    const { manifest } = addManifestClip([], ingested('h1'), MAX_LOCAL_CAP, 'cat1', true);
    expect(manifest).toEqual([clip('h1', 'cat1', 'Clip', true)]);
  });

  it('is a no-op when the hash already exists, regardless of a different name', () => {
    const before = [clip('h1', UNGROUPED_GROUP_ID, 'Old Name')];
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

describe('createGroup', () => {
  it('creates a new, empty group', () => {
    const result = createGroup([], 'c1', 'Party');
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.group).toEqual({ id: 'c1', name: 'Party' });
    expect(result.groups).toEqual([result.group]);
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(createGroup([], 'c1', '')).toEqual({ error: 'invalid-name' });
    expect(createGroup([], 'c1', '   ')).toEqual({ error: 'invalid-name' });
  });

  it('rejects once the total-group ceiling is reached', () => {
    const existing = [group('a'), group('b')];
    expect(createGroup(existing, 'c', 'New', 2)).toEqual({ error: 'too-many-groups' });
  });
});

describe('renameGroup', () => {
  it('renames an existing group', () => {
    const result = renameGroup([group('a', 'Old')], 'a', 'New');
    expect(result).toEqual([group('a', 'New')]);
  });

  it('renames Ungrouped like any other group', () => {
    const result = renameGroup([group(UNGROUPED_GROUP_ID, 'Ungrouped')], UNGROUPED_GROUP_ID, 'Memes');
    expect(result).toEqual([group(UNGROUPED_GROUP_ID, 'Memes')]);
  });

  it('rejects a nonexistent id', () => {
    expect(renameGroup([group('a')], 'missing', 'New')).toBeNull();
  });

  it('rejects an empty/whitespace-only name', () => {
    expect(renameGroup([group('a')], 'a', '')).toBeNull();
    expect(renameGroup([group('a')], 'a', '   ')).toBeNull();
  });
});

describe('deleteGroup', () => {
  it('removes the group and cascades its clips to the first survivor', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'b')];
    const result = deleteGroup(clips, [group('a'), group('b')], 'a');
    expect(result.groups).toEqual([group('b')]);
    expect(result.clips).toEqual([clip('h1', 'b'), clip('h2', 'b'), clip('h3', 'b')]);
    expect(result.removed).toEqual([]);
  });

  it('cascades to the FIRST survivor in group order, not the reserved id', () => {
    const clips = [clip('h1', 'gone')];
    const cats = [group('first'), group('gone'), group(UNGROUPED_GROUP_ID)];
    expect(deleteGroup(clips, cats, 'gone').clips).toEqual([clip('h1', 'first')]);
  });

  // Once a second group exists the reserved row is just another group.
  it('deletes the reserved Ungrouped group like any other', () => {
    const clips = [clip('h1'), clip('h2', 'a')];
    const cats = [group(UNGROUPED_GROUP_ID), group('a')];
    const result = deleteGroup(clips, cats, UNGROUPED_GROUP_ID);
    expect(result.groups).toEqual([group('a')]);
    expect(result.clips).toEqual([clip('h1', 'a'), clip('h2', 'a')]);
    expect(result.removed).toEqual([]);
  });

  it('is a no-op for a nonexistent id', () => {
    const clips = [clip('h1', 'a')];
    const cats = [group('a')];
    const result = deleteGroup(clips, cats, 'missing');
    expect(result.clips).toBe(clips);
    expect(result.groups).toBe(cats);
    expect(result.removed).toEqual([]);
  });

  it('is a no-op cascade for an empty group', () => {
    const clips = [clip('h1', 'b')];
    const result = deleteGroup(clips, [group('a'), group('b')], 'a');
    expect(result.clips).toEqual(clips);
    expect(result.groups).toEqual([group('b')]);
  });

  // Nothing survives to cascade onto, so the clips go with it, and nothing is
  // reseeded: an empty library is a state the user can deliberately reach.
  it('deleting the LAST group takes its clips and leaves no groups', () => {
    const clips = [clip('h1', 'party'), clip('h2', 'party')];
    const result = deleteGroup(clips, [group('party', 'Party Sounds')], 'party');
    expect(result.clips).toEqual([]);
    expect(result.groups).toEqual([]);
  });

  it('deletes the reserved Ungrouped row even as the last one', () => {
    const result = deleteGroup([clip('h1')], [group(UNGROUPED_GROUP_ID)], UNGROUPED_GROUP_ID);
    expect(result.groups).toEqual([]);
    expect(result.removed).toEqual(['h1']);
  });

  // The caller unlinks these: it is the one clip-deleting path that doesn't go
  // through removeClip, and the bytes would otherwise look like peer-synced
  // clips until the 30-day sweep collected them.
  it('reports the dropped clips so their cache files can be unlinked', () => {
    const clips = [clip('h1', 'party'), clip('h2', 'party')];
    expect(deleteGroup(clips, [group('party')], 'party').removed).toEqual(['h1', 'h2']);
  });

  it('reports trim originals too, since nothing references them once their clips go', () => {
    const cut = { ...clip('h1', 'party'), trim: { startMs: 0, endMs: 500, original: { hash: 'o1', durationMs: 1000, sizeBytes: 1 } } };
    expect(deleteGroup([cut, clip('h2', 'party')], [group('party')], 'party').removed).toEqual(['h1', 'o1', 'h2']);
  });

  it('withClips drops only the group clips and keeps the others', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'b'), clip('h3', 'a')];
    const result = deleteGroup(clips, [group('a'), group('b')], 'a', true);
    expect(result.groups).toEqual([group('b')]);
    expect(result.clips).toEqual([clip('h2', 'b')]);
    expect(result.removed).toEqual(['h1', 'h3']);
  });

  it('withClips never unlinks a file a clip in another group still references, and does unlink trim originals', () => {
    const cut = { ...clip('h1', 'a'), trim: { startMs: 0, endMs: 500, original: { hash: 'o1', durationMs: 1000, sizeBytes: 1 } } };
    const other = { ...clip('h2', 'b'), trim: { startMs: 0, endMs: 500, original: { hash: 'h1', durationMs: 1000, sizeBytes: 1 } } };
    const result = deleteGroup([cut, other, clip('h3', 'a')], [group('a'), group('b')], 'a', true);
    expect(result.removed).toEqual(['o1', 'h3']);
  });

  it('withClips on the last group behaves as before', () => {
    const result = deleteGroup([clip('h1', 'a')], [group('a')], 'a', true);
    expect(result.clips).toEqual([]);
    expect(result.groups).toEqual([]);
    expect(result.removed).toEqual(['h1']);
  });

  it('empties an already-clipless last group with nothing to unlink', () => {
    const result = deleteGroup([], [group(UNGROUPED_GROUP_ID)], UNGROUPED_GROUP_ID);
    expect(result.groups).toEqual([]);
    expect(result.removed).toEqual([]);
  });
});

describe('moveClipToGroup', () => {
  it('moves a clip to a new group, appended to the end', () => {
    expect(moveClipToGroup([clip('h1')], 'h1', 'a')).toEqual([clip('h1', 'a')]);
  });

  it('moves a clip back to Ungrouped', () => {
    expect(moveClipToGroup([clip('h1', 'a')], 'h1', UNGROUPED_GROUP_ID)).toEqual([clip('h1')]);
  });

  it('is a no-op for a nonexistent hash', () => {
    const clips = [clip('h1')];
    expect(moveClipToGroup(clips, 'missing', 'a')).toBe(clips);
  });

  it('with no beforeHash, moves a clip to the END of the whole list (so also the end of its group once filtered): true even when already in that group', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'b')];
    expect(moveClipToGroup(clips, 'h1', 'a')).toEqual([clip('h2', 'a'), clip('h3', 'b'), clip('h1', 'a')]);
  });

  it('is a true no-op when moving to the same group immediately before itself', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a')];
    expect(moveClipToGroup(clips, 'h1', 'a', 'h1')).toBe(clips);
  });

  it('reorders within the same group by inserting before another clip', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'a')];
    expect(moveClipToGroup(clips, 'h3', 'a', 'h1')).toEqual([clip('h3', 'a'), clip('h1', 'a'), clip('h2', 'a')]);
  });

  it('moves across groups AND positions it before a specific clip in the destination', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'b'), clip('h3', 'b')];
    expect(moveClipToGroup(clips, 'h1', 'b', 'h3')).toEqual([clip('h2', 'b'), clip('h1', 'b'), clip('h3', 'b')]);
  });

  it('falls back to appending at the end if beforeHash does not exist', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a')];
    expect(moveClipToGroup(clips, 'h1', 'a', 'missing')).toEqual([clip('h2', 'a'), clip('h1', 'a')]);
  });

  // `shared` travels with the clip, so there is no destination that can breach
  // the cap and nothing left for a move to fail on.
  it('carries the clip\'s active state across a move, even at capacity', () => {
    const clips = [
      ...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(`a${i}`, 'a', 'Clip', true)),
      clip('x', UNGROUPED_GROUP_ID, 'Clip', false),
    ];
    const moved = moveClipToGroup(clips, 'x', 'a');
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
    const result = renameClip([clip('h1', UNGROUPED_GROUP_ID, 'Old')], 'h1', 'New');
    expect(result).toEqual([clip('h1', UNGROUPED_GROUP_ID, 'New')]);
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
    const result = setClipIcon([clip('h1')], ['h1'], 'bell');
    expect(result).not.toBeNull();
    expect(result![0]).toMatchObject({ hash: 'h1', icon: 'bell' });
  });

  it('replaces an existing icon', () => {
    const result = setClipIcon([{ ...clip('h1'), icon: 'bell' }], ['h1'], 'drum');
    expect(result![0].icon).toBe('drum');
  });

  it('clears the icon on null, DELETING the key rather than storing a falsy value', () => {
    // Absent has to look identical to a never-iconed clip, both on disk and on
    // the wire: an `icon: undefined` key would serialize differently.
    const result = setClipIcon([{ ...clip('h1'), icon: 'bell' }], ['h1'], null);
    expect(result).not.toBeNull();
    expect(result![0]).not.toHaveProperty('icon');
  });

  it('clearing an already-iconless clip is a harmless no-op', () => {
    const result = setClipIcon([clip('h1')], ['h1'], null);
    expect(result![0]).not.toHaveProperty('icon');
  });

  it('rejects a nonexistent hash', () => {
    expect(setClipIcon([clip('h1')], ['missing'], 'bell')).toBeNull();
  });

  it('rejects an off-allowlist icon', () => {
    expect(setClipIcon([clip('h1')], ['h1'], 'not-a-real-icon')).toBeNull();
    expect(setClipIcon([clip('h1')], ['h1'], 'constructor')).toBeNull();
    expect(setClipIcon([clip('h1')], ['h1'], 42)).toBeNull();
  });

  it('leaves other clips referentially untouched', () => {
    const other = clip('h2');
    const result = setClipIcon([clip('h1'), other], ['h1'], 'bell');
    expect(result![1]).toBe(other);
  });
});

describe('setClipIcon and setClipColor over several clips', () => {
  it('sets several hashes in one call, leaving the rest', () => {
    const rest = clip('h3');
    const result = setClipIcon([clip('h1'), clip('h2'), rest], ['h1', 'h2'], 'bell');
    expect(result![0].icon).toBe('bell');
    expect(result![1].icon).toBe('bell');
    expect(result![2]).toBe(rest);
    expect(setClipColor([clip('h1'), clip('h2')], ['h1', 'h2'], '#ff6700')!.map((c) => c.color)).toEqual(['#ff6700', '#ff6700']);
  });

  it('skips a missing hash among present ones', () => {
    expect(setClipIcon([clip('h1')], ['missing', 'h1'], 'bell')![0].icon).toBe('bell');
    expect(setClipColor([clip('h1')], ['missing', 'h1'], '#ff6700')![0].color).toBe('#ff6700');
  });

  it('refuses when every hash is missing', () => {
    expect(setClipIcon([clip('h1')], ['x', 'y'], 'bell')).toBeNull();
    expect(setClipColor([clip('h1')], ['x', 'y'], '#ff6700')).toBeNull();
  });
});

describe('setClipColor', () => {
  it('sets a valid hex color', () => {
    const result = setClipColor([clip('h1')], ['h1'], '#ff6700');
    expect(result).not.toBeNull();
    expect(result![0]).toMatchObject({ hash: 'h1', color: '#ff6700' });
  });

  it('replaces an existing color', () => {
    const result = setClipColor([{ ...clip('h1'), color: '#ff6700' }], ['h1'], '#8b5cf6');
    expect(result![0].color).toBe('#8b5cf6');
  });

  it('clears the color on null, deleting the property', () => {
    const result = setClipColor([{ ...clip('h1'), color: '#ff6700' }], ['h1'], null);
    expect(result).not.toBeNull();
    expect(result![0]).not.toHaveProperty('color');
  });

  it('clears the color on empty string, deleting the property', () => {
    const result = setClipColor([{ ...clip('h1'), color: '#ff6700' }], ['h1'], '');
    expect(result).not.toBeNull();
    expect(result![0]).not.toHaveProperty('color');
  });

  it('clearing an already-uncolored clip is a harmless no-op', () => {
    const result = setClipColor([clip('h1')], ['h1'], null);
    expect(result![0]).not.toHaveProperty('color');
  });

  it('rejects a nonexistent hash', () => {
    expect(setClipColor([clip('h1')], ['missing'], '#ff6700')).toBeNull();
  });

  it('rejects an invalid color string or non-string', () => {
    expect(setClipColor([clip('h1')], ['h1'], 'not-a-color')).toBeNull();
    expect(setClipColor([clip('h1')], ['h1'], 'red')).toBeNull();
    expect(setClipColor([clip('h1')], ['h1'], '#fff')).toBeNull();
    expect(setClipColor([clip('h1')], ['h1'], 42)).toBeNull();
  });

  it('leaves other clips referentially untouched', () => {
    const other = clip('h2');
    const result = setClipColor([clip('h1'), other], ['h1'], '#ff6700');
    expect(result![1]).toBe(other);
  });
});

describe('setGroupShared', () => {
  const filled = (n: number, shared: boolean, groupId = 'a') =>
    Array.from({ length: n }, (_, i) => clip(`${groupId}${i}`, groupId, 'Clip', shared));

  // The bulk arm: ONE call switches the whole group, which is what keeps a
  // click at one persist and one broadcast.
  it('activates every clip in the group in one write', () => {
    const clips = [clip('h1', 'a'), clip('h2', 'a'), clip('h3', 'b')];
    expect(setGroupShared(clips, 'a', true)).toEqual({
      clips: [clip('h1', 'a', 'Clip', true), clip('h2', 'a', 'Clip', true), clip('h3', 'b')],
      skipped: 0,
    });
  });

  it('leaves other groups untouched', () => {
    const clips = [clip('h1', 'a', 'Clip', true), clip('h2', 'b', 'Clip', true)];
    expect(setGroupShared(clips, 'a', false)).toEqual({
      clips: [{ ...clip('h1', 'a'), parkedIn: 'a' }, clip('h2', 'b', 'Clip', true)],
      skipped: 0,
    });
  });

  it('activates an arbitrary number of groups: only the clip total is capped', () => {
    const clips = [clip('h1', 'a', 'Clip', true), clip('h2', 'b', 'Clip', true), clip('h3', 'c')];
    expect(setGroupShared(clips, 'c', true).clips).toEqual([
      clip('h1', 'a', 'Clip', true),
      clip('h2', 'b', 'Clip', true),
      clip('h3', 'c', 'Clip', true),
    ]);
  });

  // The whole point of the bulk arm filling rather than refusing: a group
  // bigger than the free space still activates as far as it can.
  it('FILLS to the cap in list order and reports what did not fit', () => {
    const clips = filled(MAX_ACTIVE_SOUNDBOARD_CLIPS + 3, false);
    const result = setGroupShared(clips, 'a', true);
    expect(result.skipped).toBe(3);
    expect(result.clips.filter((c) => c.shared)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
    // In order: the first N fit, the tail is what gets skipped.
    expect(result.clips.map((c) => c.shared)).toEqual(
      clips.map((_, i) => i < MAX_ACTIVE_SOUNDBOARD_CLIPS),
    );
  });

  it('accounts for clips already active in OTHER groups when filling', () => {
    const clips = [...filled(MAX_ACTIVE_SOUNDBOARD_CLIPS - 2, true, 'b'), ...filled(5, false, 'a')];
    const result = setGroupShared(clips, 'a', true);
    expect(result.skipped).toBe(3);
    expect(result.clips.filter((c) => c.shared)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  // A contract of the mutation, not of any UI path: the group button only
  // ever activates from fully-off. A naive count would still charge all 25 on
  // top of the 24 already active and refuse a call that costs one slot.
  it('charges only the clips that are not already active', () => {
    const clips = [...filled(MAX_ACTIVE_SOUNDBOARD_CLIPS - 1, true), clip('x', 'a', 'Clip', false)];
    const result = setGroupShared(clips, 'a', true);
    expect(result.skipped).toBe(0);
    expect(result.clips.every((c) => c.shared)).toBe(true);
  });

  it('skips everything, changing nothing, when the library is already full', () => {
    const clips = [...filled(MAX_ACTIVE_SOUNDBOARD_CLIPS, true, 'b'), ...filled(2, false, 'a')];
    const result = setGroupShared(clips, 'a', true);
    expect(result.skipped).toBe(2);
    expect(result.clips).toEqual(clips);
  });

  it('always allows deactivating, however many are active', () => {
    const result = setGroupShared(filled(40, true), 'a', false);
    expect(result.skipped).toBe(0);
    expect(result.clips.some((c) => c.shared)).toBe(false);
  });

  it('is a no-op for a group with no clips', () => {
    const clips = [clip('h1', 'a')];
    expect(setGroupShared(clips, 'empty', true)).toEqual({ clips, skipped: 0 });
  });

  it('deactivating Ungrouped works like any other group', () => {
    const clips = [clip('h1', UNGROUPED_GROUP_ID, 'Clip', true)];
    expect(setGroupShared(clips, UNGROUPED_GROUP_ID, false)).toEqual({
      clips: [{ ...clip('h1'), parkedIn: UNGROUPED_GROUP_ID }],
      skipped: 0,
    });
  });
});

describe('group memory', () => {
  const groups = [group('a'), group('b')];
  const toggle = (clips: SoundboardLibraryClip[], id: string, shared: boolean) =>
    applyLibraryEdit({ clips, groups }, { type: 'set-group-shared', id, shared }, () => 'unused').library.clips;
  const activeHashes = (clips: SoundboardLibraryClip[]) => clips.filter((c) => c.shared).map((c) => c.hash);
  const bank = (n: number, groupId: string, on: (i: number) => boolean) =>
    Array.from({ length: n }, (_, i) => clip(`${groupId}${i}`, groupId, 'Clip', on(i)));

  // The reported bug: a hand-picked subset came back as the top of the list.
  it('restores a hand-picked subset after switching the group off and on', () => {
    const picked = bank(30, 'a', (i) => i === 3 || i === 17 || i === 29);
    expect(activeHashes(toggle(toggle(picked, 'a', false), 'a', true))).toEqual(['a3', 'a17', 'a29']);
  });

  it('adds a clip switched on by hand while the group was off to what it restores', () => {
    const off = toggle(bank(4, 'a', (i) => i < 2), 'a', false);
    const handPicked = setClipShared(off, 'a3', true);
    if ('error' in handPicked) throw new Error('refused');
    expect(activeHashes(toggle(toggle(handPicked.clips, 'a', false), 'a', true))).toEqual(['a0', 'a1', 'a3']);
  });

  it('forgets a clip switched off by hand after the group was restored', () => {
    const restored = toggle(toggle(bank(4, 'a', (i) => i < 2), 'a', false), 'a', true);
    const dropped = setClipShared(restored, 'a0', false);
    if ('error' in dropped) throw new Error('refused');
    expect(activeHashes(toggle(toggle(dropped.clips, 'a', false), 'a', true))).toEqual(['a1']);
  });

  it('activates every clip once the whole group was switched off by hand', () => {
    const restored = toggle(toggle(bank(3, 'a', (i) => i === 0), 'a', false), 'a', true);
    const dropped = setClipShared(restored, 'a0', false);
    if ('error' in dropped) throw new Error('refused');
    expect(activeHashes(toggle(dropped.clips, 'a', true))).toEqual(['a0', 'a1', 'a2']);
  });

  it('unparks on every activation, by group or by hand', () => {
    const off = toggle(bank(2, 'a', () => true), 'a', false);
    expect(toggle(off, 'a', true).some((c) => 'parkedIn' in c)).toBe(false);
    const one = setClipShared(off, 'a0', true);
    if ('error' in one) throw new Error('refused');
    expect('parkedIn' in one.clips[0]!).toBe(false);
  });

  it('ignores a clip parked in another group', () => {
    const off = toggle(bank(2, 'a', () => true), 'a', false);
    const moved = moveClipToGroup([...off, ...bank(2, 'b', () => false)], 'a0', 'b', null);
    expect(activeHashes(toggle(moved, 'b', true))).toEqual(['b0', 'b1', 'a0']);
  });

  it('keeps a parked clip the cap skipped parked, to retry it next time', () => {
    const clips = [...bank(MAX_ACTIVE_SOUNDBOARD_CLIPS - 1, 'b', () => true), ...toggle(bank(3, 'a', () => true), 'a', false)];
    const next = setGroupShared(clips, 'a', true);
    expect(next.skipped).toBe(2);
    expect(next.clips.filter((c) => c.parkedIn === 'a').map((c) => c.hash)).toEqual(['a1', 'a2']);
  });

  it('parks the groups it evicts, so swapping back restores each subset', () => {
    const base = bank(20, 'a', (i) => i % 2 === 0);
    const other = bank(20, 'b', () => false);
    const swapped = toggle([...base, ...other], 'b', true);
    expect(activeHashes(swapped).every((h) => h.startsWith('b'))).toBe(true);
    const back = toggle(swapped, 'a', true);
    expect(activeHashes(back).filter((h) => h.startsWith('a'))).toEqual(base.filter((c) => c.shared).map((c) => c.hash));
  });

  it('makes room only for what the group restores', () => {
    const rest = bank(22, 'b', () => true);
    const small = toggle(bank(30, 'a', (i) => i < 3), 'a', false);
    expect(makeRoomForGroup([...rest, ...small], groups, 'a')).toEqual([...rest, ...small]);
  });
});

/** A syntactically valid lowercase sha256 digest. */
const hex = (seed: string): string => seed.repeat(64).slice(0, 64);

const OWN = hex('a');
const SYNCED = hex('b');
const STALE = hex('c');

describe('MAX_SYNCED_CACHE_BYTES', () => {
  it('sits far above honest usage', () => {
    // ~88KB/clip: a normal library never approaches this.
    expect(MAX_SYNCED_CACHE_BYTES / 88_000).toBeGreaterThan(2000);
  });
});

describe('reorderGroup', () => {
  const cats = () => [group('a'), group('b'), group('c')];

  it('moves a group before the target', () => {
    expect(reorderGroup(cats(), 'c', 'a').map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });

  it('moves to the end when beforeId is null', () => {
    expect(reorderGroup(cats(), 'a', null).map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });

  it('is a no-op for an unknown id', () => {
    const before = cats();
    expect(reorderGroup(before, 'nope', 'a').map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('appends when the target id is unknown, rather than dropping the group', () => {
    expect(reorderGroup(cats(), 'a', 'nope').map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });

  it('is a no-op when moving a group before itself', () => {
    const before = cats();
    expect(reorderGroup(before, 'b', 'b')).toBe(before);
  });

  it('never mutates its input', () => {
    const before = cats();
    const snapshot = before.map((x) => x.id);
    reorderGroup(before, 'c', 'a');
    expect(before.map((x) => x.id)).toEqual(snapshot);
  });

  // The seeded Ungrouped row is deliberately NOT pinned to position 0;
  // otherwise a user could never put their main group on hotkey position 1.
  it('can move the seeded Ungrouped group', () => {
    const list = [group(UNGROUPED_GROUP_ID), group('a')];
    expect(reorderGroup(list, UNGROUPED_GROUP_ID, null).map((x) => x.id)).toEqual([
      'a',
      UNGROUPED_GROUP_ID,
    ]);
  });
});

/**
 * Restores the one-click swap that the move to toggles cost, without giving
 * back the destructive behaviour it removed: a click that fits changes nothing
 * else, and a click that does not evicts as little as it can.
 */
describe('makeRoomForGroup', () => {
  const group = (id: string) => ({ id, name: id });
  const many = (n: number, groupId: string, shared: boolean) =>
    Array.from({ length: n }, (_, i) => clip(`${groupId}${i}`, groupId, 'Clip', shared));
  const activeIds = (clips: SoundboardLibraryClip[]) =>
    [...new Set(clips.filter((c) => c.shared).map((c) => c.groupId))].sort();
  /** The click itself, which composes this with the fill. */
  const activate = (clips: SoundboardLibraryClip[], groups: SoundboardGroup[], id: string) =>
    applyLibraryEdit({ clips, groups }, { type: 'set-group-shared', id, shared: true }, () => 'unused');

  it('swaps a full board for another full group', () => {
    const clips = [...many(25, 'a', true), ...many(25, 'b', false)];
    const step = activate(clips, [group('a'), group('b')], 'b');
    expect(activeIds(step.library.clips)).toEqual(['b']);
    expect(step.result).toEqual({ ok: true, skipped: 0 });
  });

  /** The base-group case the toggle exists for: a small base at the top survives. */
  it('evicts only the LAST group, leaving a base group at the top on', () => {
    const clips = [...many(5, 'base', true), ...many(20, 'rotA', true), ...many(20, 'rotB', false)];
    const step = activate(clips, [group('base'), group('rotA'), group('rotB')], 'rotB');
    expect(activeIds(step.library.clips)).toEqual(['base', 'rotB']);
    expect(step.result).toEqual({ ok: true, skipped: 0 });
  });

  /** Same rule with the sizes reversed: order decides, not size. */
  it('keeps a LARGE base at the top and drops the small group after it', () => {
    const clips = [...many(20, 'base', true), ...many(5, 'rotA', true), ...many(5, 'rotB', false)];
    const next = makeRoomForGroup(clips, [group('base'), group('rotA'), group('rotB')], 'rotB');
    expect(activeIds(next)).toEqual(['base']);
  });

  it('stops as soon as it fits rather than clearing the board', () => {
    const clips = [
      ...many(5, 'base', true),
      ...many(10, 'mid', true),
      ...many(10, 'last', true),
      ...many(10, 'want', false),
    ];
    const next = makeRoomForGroup(clips, [group('base'), group('mid'), group('last'), group('want')], 'want');
    expect(activeIds(next)).toEqual(['base', 'mid']);
  });

  it('changes nothing when the group already fits', () => {
    const clips = [...many(5, 'base', true), ...many(10, 'b', false)];
    expect(makeRoomForGroup(clips, [group('base'), group('b')], 'b')).toBe(clips);
  });

  it('changes nothing when the group is already fully active', () => {
    const clips = many(25, 'a', true);
    expect(makeRoomForGroup(clips, [group('a')], 'a')).toBe(clips);
  });

  it('never evicts the group being activated', () => {
    // Partially on and over the cap on its own: the only candidate is itself.
    const clips = [...many(20, 'a', true), ...many(20, 'a2', false)];
    const next = makeRoomForGroup(clips, [group('a'), group('a2')], 'a2');
    expect(activeIds(next)).toEqual([]);
  });

  it('skips groups that have nothing active to give', () => {
    const clips = [...many(25, 'on', true), ...many(3, 'off', false), ...many(5, 'want', false)];
    const next = makeRoomForGroup(clips, [group('on'), group('off'), group('want')], 'want');
    expect(activeIds(next)).toEqual([]);
  });

  it('still reports the tail of a group larger than the cap', () => {
    const clips = [...many(25, 'a', true), ...many(30, 'big', false)];
    expect(activate(clips, [group('a'), group('big')], 'big').result).toEqual({ ok: true, skipped: 5 });
  });

  it('makes no room when switching a group off', () => {
    const clips = [...many(20, 'a', true), ...many(5, 'b', true)];
    const step = applyLibraryEdit({ clips, groups: [group('a'), group('b')] }, { type: 'set-group-shared', id: 'b', shared: false }, () => 'unused');
    expect(activeIds(step.library.clips)).toEqual(['a']);
  });
});

// --- Trims ---

const ORIGINAL = hex('d');
const CUT = hex('e');
const RECUT = hex('f');
const original = { hash: ORIGINAL, durationMs: 10_000, sizeBytes: 120_000 };

const trimmed = (hash: string, startMs = 1000, endMs = 6000): SoundboardLibraryClip => ({
  ...clip(hash, 'party', 'Air Horn', true),
  durationMs: endMs - startMs,
  trim: { startMs, endMs, original },
});

/** What a trimmed clip reads as once it is back on its original. */
const restored = (): SoundboardLibraryClip => ({ ...clip(ORIGINAL, 'party', 'Air Horn', true), ...original });

describe('normalizeManifestEntry: trims', () => {
  it('keeps a valid trim', () => {
    expect(normalizeManifestEntry(trimmed(CUT))).toEqual(trimmed(CUT));
  });

  it('STRIPS an unusable trim but keeps the clip playing its cut', () => {
    const { trim, ...cutOnly } = trimmed(CUT);
    for (const bad of [
      null,
      'x',
      { ...trim, original: undefined },
      { ...trim, original: { ...original, hash: 'not-a-hash' } },
      { ...trim, original: { ...original, hash: CUT } },
      { ...trim, original: { ...original, sizeBytes: -1 } },
      { ...trim, endMs: 20_000 },
      { ...trim, startMs: 1000.5 },
      { ...trim, startMs: 0, endMs: original.durationMs },
    ]) {
      const result = normalizeManifestEntry({ ...trimmed(CUT), trim: bad });
      expect(result).toStrictEqual(cutOnly);
    }
  });
});

describe('clipFileHashes / unreferencedHashes', () => {
  it('owns each clip file plus every trim original', () => {
    expect([...clipFileHashes([clip(OWN), trimmed(CUT)])]).toEqual([OWN, CUT, ORIGINAL]);
  });

  // A source re-added after trimming it hashes to that trim's original.
  it('keeps a file while any remaining entry still references it', () => {
    expect(unreferencedHashes([clip(ORIGINAL)], [CUT, ORIGINAL])).toEqual([CUT]);
    expect(unreferencedHashes([trimmed(CUT)], [ORIGINAL])).toEqual([]);
    expect(unreferencedHashes([], [ORIGINAL, ORIGINAL])).toEqual([ORIGINAL]);
  });
});

describe('applyClipTrim', () => {
  const cutAudio = { hash: CUT, durationMs: 5000, sizeBytes: 60_000 };

  it('swaps the audio in place on a first trim, keeping everything the user set', () => {
    const before: SoundboardLibraryClip = { ...restored(), icon: 'bell', color: '#ff6700' };
    const result = applyClipTrim([clip(OWN), before, clip(SYNCED)], ORIGINAL, cutAudio, {
      startMs: 1000,
      endMs: 6000,
      original,
    });
    expect(result).toStrictEqual({
      clips: [clip(OWN), { ...before, ...cutAudio, trim: { startMs: 1000, endMs: 6000, original } }, clip(SYNCED)],
    });
  });

  it('re-trims against the same original', () => {
    const recut = { hash: RECUT, durationMs: 3000, sizeBytes: 40_000 };
    const result = applyClipTrim([trimmed(CUT)], CUT, recut, { startMs: 2000, endMs: 5000, original });
    expect(result).toStrictEqual({ clips: [{ ...trimmed(CUT), ...recut, trim: { startMs: 2000, endMs: 5000, original } }] });
  });

  it('restores the original and deletes the key', () => {
    expect(applyClipTrim([trimmed(CUT)], CUT, original, null)).toStrictEqual({ clips: [restored()] });
  });

  it('refuses to make a second entry for audio another clip already holds', () => {
    const recut = { ...cutAudio, hash: RECUT };
    expect(applyClipTrim([trimmed(CUT), clip(RECUT)], CUT, recut, { startMs: 1000, endMs: 6000, original })).toEqual({
      error: 'duplicate',
    });
    expect(applyClipTrim([trimmed(CUT), clip(ORIGINAL)], CUT, original, null)).toEqual({ error: 'duplicate' });
  });

  it('reports a clip removed while its cut was being made', () => {
    expect(applyClipTrim([clip(OWN)], CUT, cutAudio, null)).toEqual({ error: 'missing' });
  });
});

describe('reconcileMissingFiles', () => {
  it('drops an untrimmed clip with no file', () => {
    expect(reconcileMissingFiles([clip(OWN), clip(STALE)], [STALE])).toEqual([clip(OWN)]);
  });

  it('falls back to the original when a cut is gone', () => {
    expect(reconcileMissingFiles([trimmed(CUT)], [CUT])).toStrictEqual([restored()]);
  });

  it('keeps playing the cut when only the original is gone', () => {
    const { trim: _trim, ...cutOnly } = trimmed(CUT);
    expect(reconcileMissingFiles([trimmed(CUT)], [ORIGINAL])).toStrictEqual([cutOnly]);
  });

  it('drops a trimmed clip when both of its files are gone', () => {
    expect(reconcileMissingFiles([trimmed(CUT)], [CUT, ORIGINAL])).toEqual([]);
  });

  it('never restores onto audio another entry already holds', () => {
    expect(reconcileMissingFiles([trimmed(CUT), clip(ORIGINAL)], [CUT])).toEqual([clip(ORIGINAL)]);
    expect(reconcileMissingFiles([trimmed(CUT), trimmed(RECUT)], [CUT, RECUT]).map((c) => c.hash)).toEqual([ORIGINAL]);
  });
});

// --- One step per edit ---

/** A distinct valid content hash per index. */
const nth = (i: number): string => i.toString(16).padStart(64, '0');
const A = nth(1);
const B = nth(2);

const library = (clips: SoundboardLibraryClip[], groups = [group('g1'), group('g2')]): SoundboardLibrary => ({
  clips,
  groups,
});

const noId = (): string => {
  throw new Error('minted an id for an edit that creates nothing');
};

describe('applyLibraryEdit', () => {
  // The identity is the signal: the caller skips the write and the space-wide
  // broadcast behind it only when it gets its own library back.
  it.each([
    ['moving an unknown clip', { type: 'move-clip', hash: nth(9), groupId: 'g2', beforeHash: null }],
    ['moving a clip onto itself', { type: 'move-clip', hash: A, groupId: 'g1', beforeHash: A }],
    ['reordering an unknown group', { type: 'reorder-group', id: 'nope', beforeId: null }],
    ['reordering a group before itself', { type: 'reorder-group', id: 'g1', beforeId: 'g1' }],
    ['deleting an unknown group', { type: 'delete-group', id: 'nope' }],
    ['sharing an unknown clip', { type: 'set-clip-shared', hash: nth(9), shared: true }],
    ['removing an unknown clip', { type: 'remove-clip', hash: nth(9) }],
  ] as const)('hands back the library itself for an edit that changes nothing: %s', (_what, edit) => {
    const before = library([clip(A, 'g1')]);
    const step = applyLibraryEdit(before, edit, noId);
    expect(step.library).toBe(before);
    expect(step).toEqual({ library: before, result: { ok: true }, unlink: [] });
  });

  // The manager's group drop resolves the top half of the row right below the dragged one to this edit.
  it('commits nothing for a reorder that leaves the group or clip where it already is', () => {
    const before = library([clip(A, 'g1'), clip(B, 'g1')]);
    expect(applyLibraryEdit(before, { type: 'reorder-group', id: 'g1', beforeId: 'g2' }, noId).library).toBe(before);
    expect(applyLibraryEdit(before, { type: 'reorder-group', id: 'g2', beforeId: null }, noId).library).toBe(before);
    expect(applyLibraryEdit(before, { type: 'move-clip', hash: A, groupId: 'g1', beforeHash: B }, noId).library).toBe(before);
    expect(applyLibraryEdit(before, { type: 'move-clip', hash: B, groupId: 'g1', beforeHash: null }, noId).library).toBe(before);
    expect(applyLibraryEdit(before, { type: 'move-clip', hash: B, groupId: 'g2', beforeHash: null }, noId).library).not.toBe(before);
  });

  it.each([
    ['an empty group name', { type: 'create-group', name: '  ' }],
    ['renaming an unknown group', { type: 'rename-group', id: 'nope', name: 'Party' }],
    ['an empty clip name', { type: 'rename-clip', hash: A, name: '' }],
    ['an icon off the allowlist', { type: 'set-clip-icon', hashes: [A], icon: 'not-an-icon' }],
    ['a malformed colour', { type: 'set-clip-color', hashes: [A], color: 'orange' }],
  ] as const)('refuses %s and changes nothing', (_what, edit) => {
    const before = library([clip(A, 'g1')]);
    expect(applyLibraryEdit(before, edit, () => 'fresh')).toEqual({
      library: before,
      result: { ok: false, error: 'invalid' },
      unlink: [],
    });
  });

  it('refuses a group past the ceiling, and one more active clip at the cap', () => {
    const ceiling = library([], Array.from({ length: MAX_SOUNDBOARD_GROUPS_TOTAL }, (_, i) => group(`g${i}`)));
    expect(applyLibraryEdit(ceiling, { type: 'create-group', name: 'Party' }, () => 'fresh').result).toEqual({
      ok: false,
      error: 'too-many-groups',
    });

    const full = library([
      ...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(nth(100 + i), 'g1', 'Clip', true)),
      clip(A, 'g1'),
    ]);
    const step = applyLibraryEdit(full, { type: 'set-clip-shared', hash: A, shared: true }, noId);
    expect(step.library).toBe(full);
    expect(step.result).toEqual({ ok: false, error: 'too-many-active-clips' });
  });

  it('creates a group under the id it is given', () => {
    const step = applyLibraryEdit(library([]), { type: 'create-group', name: ' Party ' }, () => 'fresh');
    expect(step.library.groups.at(-1)).toEqual({ id: 'fresh', name: 'Party' });
    expect(step.result).toEqual({ ok: true });
  });

  it('names the last group\'s files for deletion, trim originals included, and a cascade none', () => {
    const last = applyLibraryEdit(library([trimmed(CUT)], [group('party')]), { type: 'delete-group', id: 'party' }, noId);
    expect(last.library).toEqual({ clips: [], groups: [] });
    expect(last.unlink).toEqual([CUT, ORIGINAL]);

    const cascade = applyLibraryEdit(
      library([trimmed(CUT)], [group('g0'), group('party')]),
      { type: 'delete-group', id: 'party' },
      noId,
    );
    expect(cascade.library.clips.map((c) => c.groupId)).toEqual(['g0']);
    expect(cascade.unlink).toEqual([]);
  });

  // A source re-added after trimming it hashes to that trim's original.
  it('names a removed clip\'s files, but not one another entry still references', () => {
    const step = applyLibraryEdit(
      library([trimmed(CUT), clip(ORIGINAL, 'party')], [group('party')]),
      { type: 'remove-clip', hash: CUT },
      noId,
    );
    expect(step.library.clips).toEqual([clip(ORIGINAL, 'party')]);
    expect(step.unlink).toEqual([CUT]);
  });

  it('never touches the library it was handed', () => {
    const before = library([clip(A, 'g1'), clip(B, 'g2')]);
    const snapshot = structuredClone(before);
    const step = applyLibraryEdit(before, { type: 'rename-clip', hash: A, name: 'Horn' }, noId);
    expect(step.library.clips[0]!.name).toBe('Horn');
    expect(before).toEqual(snapshot);
  });
});

describe('addIngestedClip', () => {
  it('lands active in an empty or active group, and inactive in one switched off', () => {
    expect(addIngestedClip(library([]), ingested(A), 'g1').library.clips).toEqual([
      { ...ingested(A), groupId: 'g1', shared: true },
    ]);
    const off = library([clip(B, 'g1')]);
    expect(addIngestedClip(off, ingested(A), 'g1').library.clips.at(-1)!.shared).toBe(false);
  });

  it('joins the set a switched-off group remembers, so it returns with the group', () => {
    const remembering = library([{ ...clip(B, 'g1'), parkedIn: 'g1' }]);
    expect(addIngestedClip(remembering, ingested(A), 'g1').library.clips.at(-1)).toEqual({
      ...ingested(A),
      groupId: 'g1',
      shared: false,
      parkedIn: 'g1',
    });
    expect(addIngestedClip(library([clip(B, 'g1')]), ingested(A), 'g1').library.clips.at(-1)).not.toHaveProperty('parkedIn');
  });

  it('lands inactive, rather than being refused, once the active cap is reached', () => {
    const full = library(Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(nth(100 + i), 'g1', 'Clip', true)));
    const step = addIngestedClip(full, ingested(A), 'g1');
    expect(step.result).toBe('capped');
    expect(step.library.clips.at(-1)!.shared).toBe(false);
  });

  it('activates into a fully inactive group, with no parkedIn even when the off group remembers a set', () => {
    const off = addIngestedClip(library([clip(B, 'g1')]), ingested(A), 'g1', true);
    expect(off.result).toBe('added');
    expect(off.library.clips.at(-1)).toEqual({ ...ingested(A), groupId: 'g1', shared: true });
    const remembering = library([{ ...clip(B, 'g1'), parkedIn: 'g1' }]);
    const step = addIngestedClip(remembering, ingested(A), 'g1', true);
    expect(step.result).toBe('added');
    expect(step.library.clips.at(-1)).toEqual({ ...ingested(A), groupId: 'g1', shared: true });
  });

  it('activating at the cap lands inactive as capped, parked only into an off group that remembers a set', () => {
    const actives = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => clip(nth(100 + i), 'g2', 'Clip', true));
    const plain = addIngestedClip(library([...actives, clip(B, 'g1')], [group('g1'), group('g2')]), ingested(A), 'g1', true);
    expect(plain.result).toBe('capped');
    expect(plain.library.clips.at(-1)).toEqual({ ...ingested(A), groupId: 'g1', shared: false });
    const parked = library([...actives, { ...clip(B, 'g1'), parkedIn: 'g1' }], [group('g1'), group('g2')]);
    const step = addIngestedClip(parked, ingested(A), 'g1', true);
    expect(step.result).toBe('capped');
    expect(step.library.clips.at(-1)).toEqual({ ...ingested(A), groupId: 'g1', shared: false, parkedIn: 'g1' });
  });

  it('reports content already in the library, and a full library, changing nothing', () => {
    const has = library([clip(A, 'g1')]);
    expect(addIngestedClip(has, ingested(A), 'g1')).toEqual({ library: has, result: 'duplicate', unlink: [] });
    const full = library(Array.from({ length: MAX_LOCAL_SOUNDBOARD_CLIPS }, (_, i) => clip(nth(100 + i), 'g1')));
    expect(addIngestedClip(full, ingested(A), 'g1')).toEqual({ library: full, result: 'full', unlink: [] });
  });

  // Decided when the clip is ready, not when the pick was made: the batch
  // transcodes for seconds while the manager stays usable.
  it('lands in the first group when the one it was picked for is gone', () => {
    expect(addIngestedClip(library([]), ingested(A), 'deleted').library.clips[0]!.groupId).toBe('g1');
    expect(addIngestedClip(library([]), ingested(A), undefined).library.clips[0]!.groupId).toBe('g1');
  });

  it('gives a library with no group left the first-run group back', () => {
    const step = addIngestedClip(library([], []), ingested(A), 'deleted');
    expect(step.library.groups).toEqual(defaultGroups());
    expect(step.library.clips[0]!.groupId).toBe(UNGROUPED_GROUP_ID);
  });
});

describe('normalizeManifestFile', () => {
  it.each([null, 'text', [], {}, { clips: [] }, { groups: [] }, { clips: {}, groups: [] }])(
    'reads %j as no library at all',
    (value) => {
      expect(normalizeManifestFile(value)).toBeNull();
    },
  );

  it('drops malformed entries and moves orphaned clips to the first group', () => {
    expect(
      normalizeManifestFile({ clips: [clip(A, 'gone'), { hash: 7 }], groups: [group('g1'), { id: 1 }] }),
    ).toEqual({ clips: [clip(A, 'g1')], groups: [group('g1')] });
  });

  it('gives clips with no group left the first-run group, and keeps an empty library empty', () => {
    expect(normalizeManifestFile({ clips: [clip(A, 'gone')], groups: [] })).toEqual({
      clips: [clip(A)],
      groups: defaultGroups(),
    });
    expect(normalizeManifestFile({ clips: [], groups: [] })).toEqual({ clips: [], groups: [] });
  });
});

describe('parseLibraryEdit hashes', () => {
  it.each([
    ['empty', []],
    ['not an array', A],
    ['past the clip cap', Array.from({ length: MAX_LOCAL_SOUNDBOARD_CLIPS + 1 }, () => A)],
    ['holding one bad hash', [A, 'not-a-hash']],
  ])('refuses hashes that are %s', (_what, hashes) => {
    expect(parseLibraryEdit({ type: 'set-clip-icon', hashes, icon: 'bell' })).toBeNull();
    expect(parseLibraryEdit({ type: 'set-clip-color', hashes, color: null })).toBeNull();
  });
});

describe('parseLibraryEdit', () => {
  it.each([
    { type: 'create-group', name: 'Party' },
    { type: 'rename-group', id: 'g1', name: 'Party' },
    { type: 'delete-group', id: 'g1' },
    { type: 'reorder-group', id: 'g1', beforeId: 'g2' },
    { type: 'reorder-group', id: 'g1', beforeId: null },
    { type: 'set-group-shared', id: 'g1', shared: true },
    { type: 'set-clip-shared', hash: A, shared: false },
    { type: 'move-clip', hash: A, groupId: 'g1', beforeHash: null },
    { type: 'move-clip', hash: A, groupId: 'g1', beforeHash: B },
    { type: 'rename-clip', hash: A, name: 'Horn' },
    { type: 'set-clip-icon', hashes: [A], icon: 'bell' },
    { type: 'set-clip-icon', hashes: [A], icon: null },
    { type: 'set-clip-color', hashes: [A], color: '#ff6700' },
    { type: 'set-clip-color', hashes: [A], color: null },
    { type: 'remove-clip', hash: A },
  ])('accepts %o as it is', (edit) => {
    expect(parseLibraryEdit(edit)).toEqual(edit);
  });

  it('reads an absent beforeId or beforeHash as null, and carries nothing an edit does not name', () => {
    expect(parseLibraryEdit({ type: 'reorder-group', id: 'g1' })).toEqual({ type: 'reorder-group', id: 'g1', beforeId: null });
    expect(parseLibraryEdit({ type: 'move-clip', hash: A, groupId: 'g1' })).toEqual({
      type: 'move-clip',
      hash: A,
      groupId: 'g1',
      beforeHash: null,
    });
    expect(parseLibraryEdit({ type: 'delete-group', id: 'g1', extra: 'x' })).toStrictEqual({ type: 'delete-group', id: 'g1' });
  });

  it('accepts withClips as true, false or absent', () => {
    expect(parseLibraryEdit({ type: 'delete-group', id: 'g1', withClips: true })).toStrictEqual({ type: 'delete-group', id: 'g1', withClips: true });
    expect(parseLibraryEdit({ type: 'delete-group', id: 'g1', withClips: false })).toStrictEqual({ type: 'delete-group', id: 'g1' });
    expect(parseLibraryEdit({ type: 'delete-group', id: 'g1' })).toStrictEqual({ type: 'delete-group', id: 'g1' });
  });

  it.each([
    ['nothing', null],
    ['a non-boolean withClips', { type: 'delete-group', id: 'g1', withClips: 'yes' }],
    ['a bare string', 'remove-clip'],
    ['an unknown edit', { type: 'explode' }],
    ['a malformed hash', { type: 'remove-clip', hash: 'not-a-hash' }],
    ['an uppercase hash', { type: 'remove-clip', hash: A.toUpperCase().replace(/0/g, 'F') }],
    ['a non-string id', { type: 'delete-group', id: 7 }],
    ['a non-string name', { type: 'create-group', name: 7 }],
    ['a non-boolean group flag', { type: 'set-group-shared', id: 'g1', shared: 'yes' }],
    ['a non-boolean clip flag', { type: 'set-clip-shared', hash: A, shared: 1 }],
    ['a non-string target group', { type: 'move-clip', hash: A, groupId: 7, beforeHash: null }],
    ['a stray beforeHash', { type: 'move-clip', hash: A, groupId: 'g1', beforeHash: 7 }],
    ['a stray beforeId', { type: 'reorder-group', id: 'g1', beforeId: 7 }],
    ['a non-string icon', { type: 'set-clip-icon', hashes: [A], icon: 7 }],
    ['a non-string colour', { type: 'set-clip-color', hashes: [A], color: 7 }],
  ])('refuses %s', (_what, value) => {
    expect(parseLibraryEdit(value)).toBeNull();
  });
});

describe('applyTrimResult', () => {
  const party = (clips: SoundboardLibraryClip[]): SoundboardLibrary => ({ clips, groups: [group('party')] });
  const cutAudio = { hash: CUT, durationMs: 5000, sizeBytes: 60_000 };

  it('keeps the file a first trim replaced, since it is now the original', () => {
    const step = applyTrimResult(party([restored()]), ORIGINAL, cutAudio, { startMs: 1000, endMs: 6000, original });
    expect(step.result).toBe('ok');
    expect(step.unlink).toEqual([]);
  });

  it('names the cut a re-trim or a restore replaced', () => {
    const recut = { hash: RECUT, durationMs: 3000, sizeBytes: 40_000 };
    expect(applyTrimResult(party([trimmed(CUT)]), CUT, recut, { startMs: 2000, endMs: 5000, original }).unlink).toEqual([CUT]);
    expect(applyTrimResult(party([trimmed(CUT)]), CUT, original, null).unlink).toEqual([CUT]);
  });

  it('hands back the library itself when the trim cannot apply', () => {
    const before = party([clip(OWN)]);
    expect(applyTrimResult(before, CUT, cutAudio, null)).toEqual({ library: before, result: 'missing', unlink: [] });
  });
});

describe('planClipExport', () => {
  const paths = (plan: ReturnType<typeof planClipExport>): string[] => plan.files.map((f) => f.relPath.join('/'));

  it('exports the whole library by group order, inactive clips included, and a trimmed clip as its cut', () => {
    const trimmed: SoundboardLibraryClip = {
      ...clip('c'.repeat(64), 'g1', 'Cut'),
      trim: { startMs: 0, endMs: 500, original: { hash: 'd'.repeat(64), durationMs: 1000, sizeBytes: 80_000 } },
    };
    const library: SoundboardLibrary = {
      groups: [group('g2', 'Memes'), group('g1', 'Party')],
      clips: [clip('a'.repeat(64), 'g1', 'Horn', true), trimmed, clip('b'.repeat(64), 'g2', 'Bruh')],
    };
    const plan = planClipExport(library, { kind: 'own' });
    expect(plan.root).toBe('My sounds');
    expect(paths(plan)).toEqual(['Memes/Bruh.mp3', 'Party/Horn.mp3', 'Party/Cut.mp3']);
    expect(plan.files[2]!.hash).toBe('c'.repeat(64));
  });

  it("exports one group flat under the group's name", () => {
    const library: SoundboardLibrary = {
      groups: [group('g1', 'Party'), group('g2', 'Memes')],
      clips: [clip('a'.repeat(64), 'g1', 'Horn'), clip('b'.repeat(64), 'g2', 'Bruh')],
    };
    const plan = planClipExport(library, { kind: 'group', groupId: 'g1' });
    expect(plan.root).toBe('Party');
    expect(paths(plan)).toEqual(['Horn.mp3']);
    expect(planClipExport(library, { kind: 'group', groupId: 'gone' }).files).toEqual([]);
  });

  it('numbers duplicate clip names, and groups that sanitize alike or differ only in case', () => {
    const library: SoundboardLibrary = {
      groups: [group('g1', 'A:B'), group('g2', 'a_b')],
      clips: [clip('a'.repeat(64), 'g1', 'Horn'), clip('b'.repeat(64), 'g1', 'horn'), clip('c'.repeat(64), 'g2', 'CON')],
    };
    expect(paths(planClipExport(library, { kind: 'own' }))).toEqual(['A_B/Horn.mp3', 'A_B/horn (2).mp3', 'a_b (2)/_CON.mp3']);
  });

  it('puts synced clips under each person and their group, numbering two people who share a name', () => {
    const clipMeta = (c: string, group: string) => ({ hash: c.repeat(64), name: 'Horn', group });
    const plan = planClipExport({ clips: [], groups: [] }, {
      kind: 'synced',
      owners: [
        { name: 'Alex', clips: [clipMeta('a', 'Party'), clipMeta('b', 'Party')] },
        { name: 'Alex', clips: [clipMeta('c', 'Party')] },
      ],
    });
    expect(plan.root).toBe('Synced sounds');
    expect(paths(plan)).toEqual(['Alex/Party/Horn.mp3', 'Alex/Party/Horn (2).mp3', 'Alex (2)/Party/Horn.mp3']);
  });
});

describe('parseExportRequest', () => {
  it('accepts the three kinds and rejects anything else', () => {
    expect(parseExportRequest({ kind: 'own', extra: 1 })).toEqual({ kind: 'own' });
    expect(parseExportRequest({ kind: 'group', groupId: 'g1' })).toEqual({ kind: 'group', groupId: 'g1' });
    expect(parseExportRequest({ kind: 'group' })).toBeNull();
    expect(parseExportRequest({ kind: 'synced' })).toBeNull();
    expect(parseExportRequest({ kind: 'all' })).toBeNull();
    expect(parseExportRequest(null)).toBeNull();
  });

  it('accepts a clip by a valid hash and rejects a bad one', () => {
    const hash = 'a'.repeat(64);
    expect(parseExportRequest({ kind: 'clip', hash, extra: 1 })).toEqual({ kind: 'clip', hash });
    expect(parseExportRequest({ kind: 'clip', hash: 'nope' })).toBeNull();
    expect(parseExportRequest({ kind: 'clip' })).toBeNull();
  });

  it('drops synced clips with a bad hash and caps both lists', () => {
    const good = { hash: 'a'.repeat(64), name: 'Horn', group: 'Party', icon: 'bell' };
    const parsed = parseExportRequest({
      kind: 'synced',
      owners: [
        { name: 'Alex', clips: [good, { ...good, hash: '../../evil' }, ...Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, () => good)] },
        ...Array.from({ length: MAX_PERSON_LIST }, () => ({ name: 'Bo', clips: [] })),
      ],
    });
    expect(parsed?.kind).toBe('synced');
    if (parsed?.kind !== 'synced') return;
    expect(parsed.owners).toHaveLength(MAX_PERSON_LIST);
    expect(parsed.owners[0]!.clips).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS - 1);
    expect(parsed.owners[0]!.clips[0]).toEqual({ hash: good.hash, name: 'Horn', group: 'Party' });
  });
});
