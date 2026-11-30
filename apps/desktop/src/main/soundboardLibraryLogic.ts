import type {
  SoundboardClipTrim,
  SoundboardEditResult,
  SoundboardExportRequest,
  SoundboardGroup,
  SoundboardLibrary,
  SoundboardLibraryClip,
  SoundboardLibraryEdit,
} from '@chickadee/shared';
import {
  DEFAULT_GROUP_NAME,
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_DISPLAY_NAME_LEN,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  MAX_PERSON_LIST,
  MAX_SOUNDBOARD_GROUPS_TOTAL,
  MAX_SOUNDBOARD_GROUP_NAME_LEN,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  UNGROUPED_GROUP_ID,
  clampName,
  clampString,
  defaultSharedForGroup,
  normalizeClipTrim,
  remainingActiveSlots,
  sanitizeAccentColor,
  sanitizeContentHash,
  sanitizeSoundboardIcon,
} from '@chickadee/shared';
import { availableDirName, availableFileName } from './fileTransferLogic';

/**
 * Kept free of any electron/filesystem import (like windowSize.ts and
 * hotkeyLogic.ts) so it is unit-testable; soundboardLibrary.ts owns the
 * transcode/IPC wiring. The cap MATH lives in @chickadee/shared so this file and
 * the renderer's proactive-disable UI can never disagree: here it is only
 * persistence-shape validation plus mutations that delegate to those checks.
 */

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.webm',
]);

/** Extension every cached clip is stored under: see soundboardTranscode.ts for why it's MP3, not Ogg. */
export const CACHE_EXT = '.mp3';

/**
 * Peer clips are the only unbounded population in the cache: an own library is
 * capped at MAX_LOCAL_SOUNDBOARD_CLIPS, but every distinct clip anyone ever
 * shares would otherwise land here permanently and invisibly, since synced clips
 * are deliberately NOT in the manifest. Eviction is safe by construction: a
 * dropped clip re-syncs the next time a peer advertises it, so too short a TTL
 * costs one cheap refetch, never data.
 */
export const SYNCED_CLIP_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The TTL above bounds the SLOW growth path (a tail of people the user no longer
 * talks to) but cannot bound the fast one: a peer's advertised manifest is the
 * only thing driving what this device pulls and re-advertising fresh hashes is
 * cheap, so a hostile peer could stream new clips in indefinitely: silently,
 * since synced clips have no per-clip UI, and age collects nothing when they are
 * all brand new. Own clips are exempt from both passes.
 */
export const MAX_SYNCED_CACHE_BYTES = 256 * 1024 * 1024;

/**
 * 'air-horn_02.wav' -> 'Air Horn 02': a cosmetic display-name guess, not a
 * slug/identity. Clamped like a rename: a filename is the one name source the
 * user never typed, so it is also the one that routinely overruns the cap.
 */
export function deriveClipName(filename: string): string {
  const base = filename.replace(/\.[^./\\]+$/, '');
  const words = base.replace(/[_-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'Sound';
  const name = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  return clampString(name, MAX_SOUNDBOARD_CLIP_NAME_LEN);
}

// The manifest invariant is ONE entry per hash: hashes are the clip identity
// everywhere downstream (React keys, remove-by-hash IPC, sync planning), so
// re-adding content already in the library is a silent no-op, never a duplicate.

/** Null = drop the entry. `shared` defaults to inactive rather than rejecting: always a legal state, and one click to undo. */
export function normalizeManifestEntry(value: unknown): SoundboardLibraryClip | null {
  const v = value as Partial<SoundboardLibraryClip> | null;
  if (
    !v ||
    typeof v !== 'object' ||
    typeof v.hash !== 'string' ||
    typeof v.name !== 'string' ||
    typeof v.durationMs !== 'number' ||
    typeof v.sizeBytes !== 'number' ||
    typeof v.groupId !== 'string'
  ) {
    return null;
  }
  const { hash, name, durationMs, sizeBytes, groupId } = v;
  const entry: SoundboardLibraryClip = {
    hash,
    name,
    durationMs,
    sizeBytes,
    groupId,
    shared: v.shared === true,
  };
  // Validated but NEVER a rejection reason: dropping a whole entry over a
  // cosmetic field would silently delete the user's clip, and a manifest written
  // before icons existed has no key at all.
  const icon = sanitizeSoundboardIcon(v.icon);
  const color = sanitizeAccentColor(v.color);
  const trim = normalizeTrimEntry(v.trim, hash);
  let result = entry;
  if (icon) result = { ...result, icon };
  if (color) result = { ...result, color };
  if (trim) result = { ...result, trim };
  if (!entry.shared && typeof v.parkedIn === 'string') result = { ...result, parkedIn: v.parkedIn };
  return result;
}

/**
 * Stripped rather than dropping the clip, like icon and color: an unreadable trim
 * still plays its cut and only loses its re-trim base. The original's hash becomes
 * a transcode input path, hence the sanitizer, and a range that normalizes to
 * anything but itself would misdescribe the audio actually cut.
 */
function normalizeTrimEntry(value: unknown, hash: string): SoundboardClipTrim | undefined {
  const v = value as Partial<SoundboardClipTrim> | null | undefined;
  const original = v?.original as Partial<SoundboardClipTrim['original']> | null | undefined;
  if (!v || typeof v !== 'object' || !original || typeof original !== 'object') return undefined;
  const originalHash = sanitizeContentHash(original.hash);
  const { durationMs, sizeBytes } = original;
  if (!originalHash || originalHash === hash || typeof durationMs !== 'number') return undefined;
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes < 0) return undefined;
  const range = normalizeClipTrim(v, durationMs);
  if (range === null || range === 'full' || range.startMs !== v.startMs || range.endMs !== v.endMs) return undefined;
  return { ...range, original: { hash: originalHash, durationMs, sizeBytes } };
}

/**
 * The FIRST-RUN library: one group so a new user has somewhere to drop a
 * sound. Deliberately not an invariant anyone re-applies on load: zero
 * groups is a legal state, and re-seeding would resurrect a group the
 * user had just deleted.
 */
export function defaultGroups(): SoundboardGroup[] {
  return [{ id: UNGROUPED_GROUP_ID, name: DEFAULT_GROUP_NAME }];
}

/** Null = drop. Dropping a group orphans its clips, which `reconcileOrphanGroups` cleans up right after. */
export function normalizeGroupEntry(value: unknown): SoundboardGroup | null {
  const v = value as Partial<SoundboardGroup> | null;
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || typeof v.name !== 'string') return null;
  const name = clampString(v.name, MAX_SOUNDBOARD_GROUP_NAME_LEN);
  if (!name) return null;
  return { id: v.id, name };
}

/**
 * Corrupted group metadata shouldn't destroy the CLIP, unlike a corrupted
 * clip entry which normalizeManifestEntry drops outright. Falls back to the
 * FIRST group rather than the reserved id, which may no longer exist. Only
 * reachable with a group to land on: a clip-bearing manifest with none is
 * repaired by the caller before this runs.
 */
export function reconcileOrphanGroups(
  clips: SoundboardLibraryClip[],
  groups: SoundboardGroup[],
): SoundboardLibraryClip[] {
  const fallback = groups[0]?.id ?? UNGROUPED_GROUP_ID;
  const ids = new Set(groups.map((c) => c.id));
  return clips.map((c) => (ids.has(c.groupId) ? c : { ...c, groupId: fallback }));
}

/**
 * The manifest file as load reads it. Null for a shape it cannot read at all,
 * an old bare-array manifest included (the intended drop-on-load, no
 * migration), so the caller starts from the first-run library and leaves the
 * file as it was.
 *
 * Zero groups is LEGAL, since the user may delete them all, but only alongside
 * zero clips, since a clip has to live in one. A manifest that still lists clips
 * with no group left is corrupt rather than deliberate, so it gets the first-run
 * group back to land them on; seeding unconditionally would resurrect a group
 * the user had deleted.
 */
export function normalizeManifestFile(parsed: unknown): SoundboardLibrary | null {
  const p = parsed as Partial<SoundboardLibrary> | null;
  if (!p || typeof p !== 'object' || Array.isArray(p) || !Array.isArray(p.clips) || !Array.isArray(p.groups)) {
    return null;
  }
  const parsedGroups = p.groups.map(normalizeGroupEntry).filter((g): g is SoundboardGroup => g !== null);
  const clips = p.clips.map(normalizeManifestEntry).filter((c): c is SoundboardLibraryClip => c !== null);
  const groups = parsedGroups.length === 0 && clips.length > 0 ? defaultGroups() : parsedGroups;
  return { clips: reconcileOrphanGroups(clips, groups), groups };
}

/**
 * A hash already present is a silent no-op. `shared` is the caller's decision
 * (see `defaultSharedForGroup`), already cap-checked: landing a clip
 * INACTIVE is always legal, so this never fails on the active cap.
 */
export function addManifestClip(
  manifest: SoundboardLibraryClip[],
  clip: { hash: string; name: string; durationMs: number; sizeBytes: number; parkedIn?: string },
  maxClips: number = MAX_LOCAL_SOUNDBOARD_CLIPS,
  groupId: string = UNGROUPED_GROUP_ID,
  shared = false,
): { manifest: SoundboardLibraryClip[]; changed: boolean; error?: 'cap' } {
  if (manifest.some((c) => c.hash === clip.hash)) return { manifest, changed: false };
  if (manifest.length >= maxClips) return { manifest, changed: false, error: 'cap' };
  return { manifest: [...manifest, { ...clip, groupId, shared }], changed: true };
}

/**
 * One edit's effect on the whole library. `library` is the INPUT object itself
 * when nothing changed, which is how the caller knows to skip the write and the
 * space-wide broadcast behind it. `unlink` names the cache files no entry
 * references any more, to delete only after the commit.
 */
export interface LibraryStep<R = SoundboardEditResult> {
  library: SoundboardLibrary;
  result: R;
  unlink: string[];
}

/**
 * Where a freshly transcoded clip lands, decided against the library as it is
 * NOW: a batch transcodes for seconds while the manager stays usable, so the
 * group it was picked for may be gone by the time a clip is ready. A stale id
 * falls to the first group, and a library left with none gets the first-run
 * group back, the repair load makes. The cap decides how a clip LANDS, never
 * whether it is refused, since an inactive clip is always legal.
 */
export function addIngestedClip(
  library: SoundboardLibrary,
  clip: { hash: string; name: string; durationMs: number; sizeBytes: number },
  groupId: unknown,
  activate = false,
): LibraryStep<'added' | 'capped' | 'duplicate' | 'full'> {
  const groups = library.groups.length > 0 ? library.groups : defaultGroups();
  const target = typeof groupId === 'string' && groups.some((g) => g.id === groupId) ? groupId : groups[0]!.id;
  const groupOn = defaultSharedForGroup(library.clips, target);
  const wanted = activate || groupOn;
  const shared = wanted && remainingActiveSlots(library.clips) > 0;
  // Into a group that is off but remembers a set, the clip joins the set, so it returns with the group.
  const entry = !groupOn && !shared && remembers(library.clips, target) ? { ...clip, parkedIn: target } : clip;
  const added = addManifestClip(library.clips, entry, MAX_LOCAL_SOUNDBOARD_CLIPS, target, shared);
  if (!added.changed) return { library, result: added.error === 'cap' ? 'full' : 'duplicate', unlink: [] };
  return { library: { clips: added.manifest, groups }, result: wanted && !shared ? 'capped' : 'added', unlink: [] };
}

/**
 * Every cache file the manifest owns: each clip's audio plus the original a trim
 * is cut from. One file can back two entries (a source re-added after trimming it
 * hashes to that trim's original), so this set, never one clip's hash, decides
 * whether a file may be deleted.
 */
export function clipFileHashes(clips: readonly SoundboardLibraryClip[]): Set<string> {
  const hashes = new Set<string>();
  for (const c of clips) {
    hashes.add(c.hash);
    if (c.trim) hashes.add(c.trim.original.hash);
  }
  return hashes;
}

export function unreferencedHashes(clips: readonly SoundboardLibraryClip[], candidates: Iterable<string>): string[] {
  const referenced = clipFileHashes(clips);
  return [...new Set(candidates)].filter((h) => !referenced.has(h));
}

function withoutTrim(clip: SoundboardLibraryClip): SoundboardLibraryClip {
  const next = { ...clip };
  delete next.trim;
  return next;
}

/**
 * Swaps a clip's audio IN PLACE, so its name, icon, colour, group, order and
 * Active state survive, and so does every trigger position pointing at it.
 * `trim: null` is a restore and deletes the key, matching an untrimmed entry.
 */
export function applyClipTrim(
  clips: SoundboardLibraryClip[],
  hash: string,
  audio: SoundboardClipTrim['original'],
  trim: SoundboardClipTrim | null,
): { clips: SoundboardLibraryClip[] } | { error: 'missing' | 'duplicate' } {
  if (!clips.some((c) => c.hash === hash)) return { error: 'missing' };
  if (audio.hash !== hash && clips.some((c) => c.hash === audio.hash)) return { error: 'duplicate' };
  return {
    clips: clips.map((c) => {
      if (c.hash !== hash) return c;
      const next = { ...c, hash: audio.hash, durationMs: audio.durationMs, sizeBytes: audio.sizeBytes };
      return trim ? { ...next, trim } : withoutTrim(next);
    }),
  };
}

/** A trim's last step: the cut swapped in, and the cut it replaced deleted once no entry references it. */
export function applyTrimResult(
  library: SoundboardLibrary,
  hash: string,
  audio: SoundboardClipTrim['original'],
  trim: SoundboardClipTrim | null,
): LibraryStep<'ok' | 'missing' | 'duplicate'> {
  const applied = applyClipTrim(library.clips, hash, audio, trim);
  if ('error' in applied) return { library, result: applied.error, unlink: [] };
  return {
    library: { clips: applied.clips, groups: library.groups },
    result: 'ok',
    unlink: unreferencedHashes(applied.clips, [hash]),
  };
}


/** The total-group ceiling is organization headroom, unrelated to the much smaller active-clip cap. */
export function createGroup(
  groups: SoundboardGroup[],
  id: string,
  name: unknown,
  maxGroups: number = MAX_SOUNDBOARD_GROUPS_TOTAL,
): { groups: SoundboardGroup[]; group: SoundboardGroup } | { error: 'invalid-name' | 'too-many-groups' } {
  const clamped = clampString(name, MAX_SOUNDBOARD_GROUP_NAME_LEN);
  if (!clamped) return { error: 'invalid-name' };
  if (groups.length >= maxGroups) return { error: 'too-many-groups' };
  const group: SoundboardGroup = { id, name: clamped };
  return { groups: [...groups, group], group };
}

/** Rename a group. Null = rejected (unknown id, or empty/whitespace-only name). */
export function renameGroup(groups: SoundboardGroup[], id: string, name: unknown): SoundboardGroup[] | null {
  const clamped = clampString(name, MAX_SOUNDBOARD_GROUP_NAME_LEN);
  if (!clamped) return null;
  if (!groups.some((c) => c.id === id)) return null;
  return groups.map((c) => (c.id === id ? { ...c, name: clamped } : c));
}

/**
 * Three shapes, decided by whether anything would survive and by `withClips`.
 *
 * With other groups present, the row goes and its clips cascade to the FIRST
 * surviving group, so deleting a group never destroys sounds. Any group can be
 * deleted this way, the reserved one included: once a second exists it is just
 * another group. With `withClips` its clips are dropped instead, and `removed`
 * skips any cache file another surviving clip still references.
 *
 * Deleting the LAST one has nowhere to cascade to, so its clips go with it and
 * the library is left with no groups at all: a legal state the user leaves
 * by adding one. `removed` names the cache files (trim originals included) the
 * caller must unlink: this is the one path that deletes clips without going
 * through `removeClip`, and without it their bytes would sit in the cache looking
 * like peer-synced clips until the 30-day sweep collected them.
 */
export function deleteGroup(
  clips: SoundboardLibraryClip[],
  groups: SoundboardGroup[],
  id: string,
  withClips = false,
): { clips: SoundboardLibraryClip[]; groups: SoundboardGroup[]; removed: string[] } {
  if (!groups.some((c) => c.id === id)) return { clips, groups, removed: [] };

  const survivors = groups.filter((c) => c.id !== id);
  if (survivors.length === 0) {
    return { clips: [], groups: [], removed: [...clipFileHashes(clips)] };
  }
  if (withClips) {
    const dropped = clips.filter((c) => c.groupId === id);
    const kept = clips.filter((c) => c.groupId !== id);
    return { clips: kept, groups: survivors, removed: unreferencedHashes(kept, clipFileHashes(dropped)) };
  }
  const fallback = survivors[0]!.id;
  return {
    clips: clips.map((c) => (c.groupId === id ? { ...c, groupId: fallback } : c)),
    groups: survivors,
    removed: [],
  };
}

/**
 * `beforeId: null` moves it to the end. Group order is load-bearing, not
 * cosmetic: `activeClips` orders by group first and positional trigger
 * bindings index into that, so this decides which block of hotkeys each
 * group occupies. The seeded Ungrouped row is deliberately MOVABLE and
 * (once a second group exists) deletable, since pinning it first would stop a
 * user putting their main group first.
 */
export function reorderGroup(
  groups: SoundboardGroup[],
  id: string,
  beforeId: string | null = null,
): SoundboardGroup[] {
  if (id === beforeId) return groups;
  const moving = groups.find((c) => c.id === id);
  if (!moving) return groups;
  const rest = groups.filter((c) => c.id !== id);
  const at = beforeId === null ? rest.length : rest.findIndex((c) => c.id === beforeId);
  const index = at === -1 ? rest.length : at;
  if (groups[index] === moving) return groups;
  return [...rest.slice(0, index), moving, ...rest.slice(index)];
}

/**
 * Drag position IS clip order, so this repositions as well as moves. It cannot
 * fail: `shared` travels with the clip, so a move never changes the active
 * total and there is nothing to cap-check. `beforeHash: null` appends; a given
 * `beforeHash` inserts immediately before that clip and need not belong to the
 * destination group.
 */
export function moveClipToGroup(
  clips: SoundboardLibraryClip[],
  hash: string,
  groupId: string,
  beforeHash: string | null = null,
): SoundboardLibraryClip[] {
  const clip = clips.find((c) => c.hash === hash);
  if (!clip || hash === beforeHash) return clips;
  const moved: SoundboardLibraryClip = { ...clip, groupId };
  const rest = clips.filter((c) => c.hash !== hash);
  const insertAt = beforeHash === null ? rest.length : rest.findIndex((c) => c.hash === beforeHash);
  const at = insertAt === -1 ? rest.length : insertAt;
  if (clip.groupId === groupId && clips[at] === clip) return clips;
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

/** Rename a clip. Null = rejected (unknown hash, or empty/whitespace-only name). */
export function renameClip(clips: SoundboardLibraryClip[], hash: string, name: unknown): SoundboardLibraryClip[] | null {
  const clamped = clampString(name, MAX_SOUNDBOARD_CLIP_NAME_LEN);
  if (!clamped) return null;
  if (!clips.some((c) => c.hash === hash)) return null;
  return clips.map((c) => (c.hash === hash ? { ...c, name: clamped } : c));
}

/**
 * Passing `icon: null` CLEARS it (the picker's "None" cell), and must DELETE the
 * key rather than store a falsy value, so the manifest keeps matching what a
 * never-iconed clip looks like on disk and on the wire.
 */
export function setClipIcon(
  clips: SoundboardLibraryClip[],
  hashes: readonly string[],
  icon: unknown,
): SoundboardLibraryClip[] | null {
  const targets = new Set(hashes);
  if (!clips.some((c) => targets.has(c.hash))) return null;
  const clearing = icon === null;
  const resolved = clearing ? undefined : sanitizeSoundboardIcon(icon);
  if (!clearing && !resolved) return null;
  return clips.map((c) => {
    if (!targets.has(c.hash)) return c;
    if (!resolved) {
      const next = { ...c };
      delete next.icon;
      return next;
    }
    return { ...c, icon: resolved };
  });
}

/** null or '' clears the field, so the entry keeps matching what an uncolored clip looks like. */
export function setClipColor(
  clips: SoundboardLibraryClip[],
  hashes: readonly string[],
  color: unknown,
): SoundboardLibraryClip[] | null {
  const targets = new Set(hashes);
  if (!clips.some((c) => targets.has(c.hash))) return null;
  const clearing = color === null || color === '';
  const resolved = clearing ? undefined : sanitizeAccentColor(color);
  if (!clearing && !resolved) return null;
  return clips.map((c) => {
    if (!targets.has(c.hash)) return c;
    if (!resolved) {
      const next = { ...c };
      delete next.color;
      return next;
    }
    return { ...c, color: resolved };
  });
}

/**
 * One clip, all or nothing: unlike the group arm below there is nothing to
 * partially fill, so a full library is a plain refusal. Deactivating always
 * succeeds: retracting can only lower the active total.
 */
export function setClipShared(
  clips: SoundboardLibraryClip[],
  hash: string,
  shared: boolean,
): { clips: SoundboardLibraryClip[] } | { error: 'too-many-active-clips' } {
  const clip = clips.find((c) => c.hash === hash);
  if (!clip) return { clips };
  if (shared && !clip.shared && remainingActiveSlots(clips) === 0) return { error: 'too-many-active-clips' };
  return { clips: clips.map((c) => (c.hash !== hash ? c : shared ? activated(c) : { ...c, shared })) };
}

/**
 * A group switched off REMEMBERS what was on: its active clips are parked in it,
 * and switching it back on restores exactly those, so a hand-picked subset
 * survives the round trip instead of coming back as the top of the list. Clips
 * parked earlier stay parked, so the memory accumulates until the group is next
 * switched on. Only an inactive clip is ever parked: every activation unparks.
 */
function parkGroups(clips: SoundboardLibraryClip[], ids: ReadonlySet<string>): SoundboardLibraryClip[] {
  return clips.map((c) => (ids.has(c.groupId) && c.shared ? { ...c, shared: false, parkedIn: c.groupId } : c));
}

function activated(clip: SoundboardLibraryClip): SoundboardLibraryClip {
  const next = { ...clip, shared: true };
  delete next.parkedIn;
  return next;
}

/** `parkedIn` names the group that parked the clip, so one moved elsewhere never counts toward its new group. */
function remembers(clips: readonly SoundboardLibraryClip[], groupId: string): boolean {
  return clips.some((c) => c.groupId === groupId && c.parkedIn === groupId);
}

/** What switching `groupId` on activates: the clips it parked, or every inactive one when it parked none. */
function restoresClip(clips: readonly SoundboardLibraryClip[], groupId: string): (c: SoundboardLibraryClip) => boolean {
  const remembered = remembers(clips, groupId);
  return (c) => c.groupId === groupId && !c.shared && (!remembered || c.parkedIn === groupId);
}

/**
 * Free enough slots for `groupId` by switching OTHER groups off whole, so a
 * click on a group that cannot fit SWAPS rather than being half-honoured. A
 * full board otherwise made the toggle useless exactly where it matters most:
 * with 25 clips on, clicking the next 25-clip group activated nothing and
 * reported all 25 as skipped.
 *
 * Two rules decide what goes, and both are load-bearing:
 *
 * - only when the group would not fit ENTIRELY, so an ordinary additive click
 *   with room to spare never disturbs anything;
 * - whole groups, from the END of the user's own group order, stopping the
 *   moment it fits. Group order already decides which trigger positions each
 *   group occupies, so it is the one signal the user controls: a base group
 *   kept at the top is evicted LAST, and in the usual shape never at all.
 *
 * The clicked group is expressed intent and what was already on is not, so this
 * honours the click in full at the smallest cost to prior state. The one case it
 * cannot save is a base group that is the only thing left to take. An evicted
 * group is parked, not wiped, so swapping back restores its own subset.
 */
export function makeRoomForGroup(
  clips: SoundboardLibraryClip[],
  groups: readonly SoundboardGroup[],
  groupId: string,
): SoundboardLibraryClip[] {
  const activeIn = (id: string): number =>
    clips.reduce((n, c) => (c.groupId === id && c.shared ? n + 1 : n), 0);
  const restores = restoresClip(clips, groupId);
  const needed = clips.reduce((n, c) => (restores(c) ? n + 1 : n), 0);
  let free = remainingActiveSlots(clips);
  if (needed === 0 || free >= needed) return clips;

  const evict = new Set<string>();
  for (let i = groups.length - 1; i >= 0 && free < needed; i -= 1) {
    const id = groups[i].id;
    if (id === groupId) continue;
    const active = activeIn(id);
    if (active === 0) continue;
    evict.add(id);
    free += active;
  }
  if (evict.size === 0) return clips;
  return parkGroups(clips, evict);
}

/**
 * The bulk arm of the same switch: one call switches the whole group, so a
 * click stays ONE persist and ONE space-wide manifest broadcast rather than one
 * per clip. Off parks the group; on restores what it parked (`restoresClip`).
 *
 * **It FILLS rather than refuses.** More clips than free slots activates as
 * many as fit, in list order, and leaves the group Partial: refusing
 * outright made a large group's button simply dead, when turning twelve of
 * its clips on by hand was already allowed one switch at a time. `skipped` is
 * all a caller needs to explain the outcome; there is no failure mode left.
 */
export function setGroupShared(
  clips: SoundboardLibraryClip[],
  groupId: string,
  shared: boolean,
): { clips: SoundboardLibraryClip[]; skipped: number } {
  if (!shared) return { clips: parkGroups(clips, new Set([groupId])), skipped: 0 };
  const restores = restoresClip(clips, groupId);
  let slots = remainingActiveSlots(clips);
  let skipped = 0;
  const next = clips.map((c) => {
    if (!restores(c)) return c;
    if (slots === 0) {
      skipped += 1;
      return c;
    }
    slots -= 1;
    return activated(c);
  });
  return { clips: next, skipped };
}

/**
 * The renderer's edit as main accepts it, or null. Every check the per-edit
 * handlers used to make lives here, so the one channel is never reached with
 * anything the steps were not written for: the shape by type, a sanitized
 * content hash wherever one is named, an absent `beforeId`/`beforeHash` read as
 * null. It builds a fresh object rather than passing the payload on, so nothing
 * else the renderer put on it travels further. Icon and colour only have to be
 * strings or null here; whether one is allowlisted or well formed is the step's
 * refusal to make.
 */
export function parseLibraryEdit(value: unknown): SoundboardLibraryEdit | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const text = (x: unknown): x is string => typeof x === 'string';
  const before = (x: unknown): string | null | undefined => (x === undefined || x === null ? null : text(x) ? x : undefined);
  const hashList = (x: unknown): string[] | null => {
    if (!Array.isArray(x) || x.length === 0 || x.length > MAX_LOCAL_SOUNDBOARD_CLIPS) return null;
    const out: string[] = [];
    for (const item of x) {
      const h = sanitizeContentHash(item);
      if (!h) return null;
      out.push(h);
    }
    return out;
  };
  const hash = sanitizeContentHash(v.hash);
  switch (v.type) {
    case 'create-group':
      return text(v.name) ? { type: 'create-group', name: v.name } : null;
    case 'rename-group':
      return text(v.id) && text(v.name) ? { type: 'rename-group', id: v.id, name: v.name } : null;
    case 'delete-group':
      if (!text(v.id) || (v.withClips !== undefined && typeof v.withClips !== 'boolean')) return null;
      return v.withClips ? { type: 'delete-group', id: v.id, withClips: true } : { type: 'delete-group', id: v.id };
    case 'reorder-group': {
      const beforeId = before(v.beforeId);
      return text(v.id) && beforeId !== undefined ? { type: 'reorder-group', id: v.id, beforeId } : null;
    }
    case 'set-group-shared':
      return text(v.id) && typeof v.shared === 'boolean' ? { type: 'set-group-shared', id: v.id, shared: v.shared } : null;
    case 'set-clip-shared':
      return hash && typeof v.shared === 'boolean' ? { type: 'set-clip-shared', hash, shared: v.shared } : null;
    case 'move-clip': {
      const beforeHash = before(v.beforeHash);
      return hash && text(v.groupId) && beforeHash !== undefined
        ? { type: 'move-clip', hash, groupId: v.groupId, beforeHash }
        : null;
    }
    case 'rename-clip':
      return hash && text(v.name) ? { type: 'rename-clip', hash, name: v.name } : null;
    case 'set-clip-icon': {
      const hashes = hashList(v.hashes);
      return hashes && (v.icon === null || text(v.icon)) ? { type: 'set-clip-icon', hashes, icon: v.icon } : null;
    }
    case 'set-clip-color': {
      const hashes = hashList(v.hashes);
      return hashes && (v.color === null || text(v.color)) ? { type: 'set-clip-color', hashes, color: v.color } : null;
    }
    case 'remove-clip':
      return hash ? { type: 'remove-clip', hash } : null;
    default:
      return null;
  }
}

const DONE: SoundboardEditResult = { ok: true };

function changed(
  library: SoundboardLibrary,
  clips: SoundboardLibraryClip[],
  groups: SoundboardGroup[],
  result: SoundboardEditResult = DONE,
  unlink: string[] = [],
): LibraryStep {
  const same = clips === library.clips && groups === library.groups;
  return { library: same ? library : { clips, groups }, result, unlink };
}

function refused(library: SoundboardLibrary, error: SoundboardEditResult['error']): LibraryStep {
  return { library, result: { ok: false, error }, unlink: [] };
}

/**
 * Every renderer edit as one step over the whole library, composed from the
 * decisions above, so the handler has one commit to make and nothing to decide.
 * `newId` mints a created group's id, a parameter so this stays pure.
 */
export function applyLibraryEdit(
  library: SoundboardLibrary,
  edit: SoundboardLibraryEdit,
  newId: () => string,
): LibraryStep {
  const { clips, groups } = library;
  switch (edit.type) {
    case 'create-group': {
      const created = createGroup(groups, newId(), edit.name);
      if ('error' in created) return refused(library, created.error === 'too-many-groups' ? 'too-many-groups' : 'invalid');
      return changed(library, clips, created.groups);
    }
    case 'rename-group': {
      const renamed = renameGroup(groups, edit.id, edit.name);
      return renamed ? changed(library, clips, renamed) : refused(library, 'invalid');
    }
    case 'delete-group': {
      const deleted = deleteGroup(clips, groups, edit.id, edit.withClips);
      return changed(library, deleted.clips, deleted.groups, DONE, deleted.removed);
    }
    case 'reorder-group':
      return changed(library, clips, reorderGroup(groups, edit.id, edit.beforeId));
    case 'set-group-shared': {
      // Activating makes room first, so a click on a group that cannot fit
      // swaps instead of activating nothing and reporting every clip skipped.
      const base = edit.shared ? makeRoomForGroup(clips, groups, edit.id) : clips;
      const next = setGroupShared(base, edit.id, edit.shared);
      return changed(library, next.clips, groups, { ok: true, skipped: next.skipped });
    }
    case 'set-clip-shared': {
      const next = setClipShared(clips, edit.hash, edit.shared);
      return 'error' in next ? refused(library, next.error) : changed(library, next.clips, groups);
    }
    case 'move-clip':
      return changed(library, moveClipToGroup(clips, edit.hash, edit.groupId, edit.beforeHash), groups);
    case 'rename-clip': {
      const next = renameClip(clips, edit.hash, edit.name);
      return next ? changed(library, next, groups) : refused(library, 'invalid');
    }
    case 'set-clip-icon': {
      const next = setClipIcon(clips, edit.hashes, edit.icon);
      return next ? changed(library, next, groups) : refused(library, 'invalid');
    }
    case 'set-clip-color': {
      const next = setClipColor(clips, edit.hashes, edit.color);
      return next ? changed(library, next, groups) : refused(library, 'invalid');
    }
    case 'remove-clip': {
      const removed = clips.find((c) => c.hash === edit.hash);
      if (!removed) return changed(library, clips, groups);
      const kept = clips.filter((c) => c !== removed);
      return changed(library, kept, groups, DONE, unreferencedHashes(kept, clipFileHashes([removed])));
    }
  }
}

/**
 * The repair for files that vanished under the manifest. A trimmed clip whose cut
 * is gone falls back to its original rather than disappearing, unless another
 * entry already holds that audio; one whose original is gone keeps playing its cut
 * and only loses its re-trim base; an untrimmed clip with no file is dropped.
 */
export function reconcileMissingFiles(
  clips: readonly SoundboardLibraryClip[],
  missingHashes: Iterable<string>,
): SoundboardLibraryClip[] {
  const missing = new Set(missingHashes);
  const taken = new Set(clips.map((c) => c.hash));
  return clips.flatMap((c) => {
    const { trim } = c;
    const originalGone = !!trim && missing.has(trim.original.hash);
    if (!missing.has(c.hash)) return [originalGone ? withoutTrim(c) : c];
    if (!trim || originalGone || taken.has(trim.original.hash)) return [];
    taken.add(trim.original.hash);
    return [withoutTrim({ ...c, ...trim.original })];
  });
}

/** The renderer's export request, rebuilt field by field like parseLibraryEdit; a synced clip with a bad hash is dropped. */
export function parseExportRequest(value: unknown): SoundboardExportRequest | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.kind === 'own') return { kind: 'own' };
  if (v.kind === 'clip') {
    const hash = sanitizeContentHash(v.hash);
    return hash ? { kind: 'clip', hash } : null;
  }
  if (v.kind === 'group') return typeof v.groupId === 'string' ? { kind: 'group', groupId: v.groupId } : null;
  if (v.kind !== 'synced' || !Array.isArray(v.owners)) return null;
  const owners = v.owners.slice(0, MAX_PERSON_LIST).map((raw: unknown) => {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const clips = (Array.isArray(o.clips) ? o.clips : []).slice(0, MAX_ACTIVE_SOUNDBOARD_CLIPS).flatMap((c: unknown) => {
      const meta = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
      const hash = sanitizeContentHash(meta.hash);
      if (!hash) return [];
      return [{ hash, name: clampName(meta.name, MAX_SOUNDBOARD_CLIP_NAME_LEN), group: clampName(meta.group, MAX_SOUNDBOARD_GROUP_NAME_LEN) }];
    });
    return { name: clampName(o.name, MAX_DISPLAY_NAME_LEN), clips };
  });
  return { kind: 'synced', owners };
}

/** A folder level of an export: `key` tells apart two folders that share a name (two peers called Alex). */
interface ExportDir {
  key: string;
  name: string;
}

/**
 * The export's root folder name, and each clip's path under it with every folder
 * and file name free WITHIN the export; main makes the root itself new, so nothing
 * is ever overwritten. A trimmed clip exports its cut: `hash` is what everyone hears.
 */
export function planClipExport(
  library: SoundboardLibrary,
  request: Exclude<SoundboardExportRequest, { kind: 'clip' }>,
): { root: string; files: { relPath: string[]; hash: string }[] } {
  let root: string;
  let entries: { dirs: ExportDir[]; name: string; hash: string }[];
  if (request.kind === 'synced') {
    root = 'Synced sounds';
    entries = request.owners.flatMap((o, i) =>
      o.clips.map((c) => ({ dirs: [{ key: String(i), name: o.name }, { key: c.group, name: c.group }], name: c.name, hash: c.hash })),
    );
  } else {
    const groups = request.kind === 'group' ? library.groups.filter((g) => g.id === request.groupId) : library.groups;
    root = request.kind === 'group' ? (groups[0]?.name ?? '') : 'My sounds';
    entries = groups.flatMap((g) =>
      library.clips
        .filter((c) => c.groupId === g.id)
        .map((c) => ({ dirs: request.kind === 'group' ? [] : [{ key: g.id, name: g.name }], name: c.name, hash: c.hash })),
    );
  }
  // Lowercased: Windows paths are case-insensitive, so "Alex" and "alex" are one folder.
  const taken = new Map<string, Set<string>>();
  const claim = (parent: string[], pick: (isTaken: (name: string) => boolean) => string): string => {
    const at = parent.join('/');
    const names = taken.get(at) ?? new Set<string>();
    taken.set(at, names);
    const name = pick((candidate) => names.has(candidate.toLowerCase()));
    names.add(name.toLowerCase());
    return name;
  };
  const dirs = new Map<string, string[]>();
  const files = entries.map(({ dirs: path, name, hash }) => {
    let parent: string[] = [];
    let id = '';
    for (const dir of path) {
      id += `\0${dir.key}`;
      let resolved = dirs.get(id);
      if (!resolved) {
        resolved = [...parent, claim(parent, (isTaken) => availableDirName(dir.name, isTaken))];
        dirs.set(id, resolved);
      }
      parent = resolved;
    }
    return { relPath: [...parent, claim(parent, (isTaken) => availableFileName(`${name}${CACHE_EXT}`, isTaken))], hash };
  });
  return { root, files };
}
