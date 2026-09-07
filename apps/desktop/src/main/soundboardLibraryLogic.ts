import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import {
  DEFAULT_GROUP_NAME,
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  MAX_SOUNDBOARD_GROUPS_TOTAL,
  MAX_SOUNDBOARD_GROUP_NAME_LEN,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  UNGROUPED_GROUP_ID,
  clampString,
  remainingActiveSlots,
  sanitizeAccentColor,
  sanitizeContentHash,
  sanitizeSoundboardIcon,
} from '@chickadee/shared';

/**
 * Kept free of any electron/filesystem import (like windowSize.ts and
 * hotkeyLogic.ts) so it is unit-testable; soundboardLibrary.ts owns the
 * ffmpeg/IPC wiring. The cap MATH lives in @chickadee/shared so this file and
 * the renderer's proactive-disable UI can never disagree — here it is only
 * persistence-shape validation plus mutations that delegate to those checks.
 */

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.webm',
]);

/** Extension every cached clip is stored under — see soundboardTranscode.ts for why it's MP3, not Ogg. */
export const CACHE_EXT = '.mp3';

const TEMP_PREFIX = '.tmp-';

const PART_SUFFIX = '.part';

/**
 * Peer clips are the only unbounded population in the cache: an own library is
 * capped at MAX_LOCAL_SOUNDBOARD_CLIPS, but every distinct clip anyone ever
 * shares would otherwise land here permanently and invisibly, since synced clips
 * are deliberately NOT in the manifest. Eviction is safe by construction — a
 * dropped clip re-syncs the next time a peer advertises it, so too short a TTL
 * costs one cheap refetch, never data.
 */
export const SYNCED_CLIP_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The TTL above bounds the SLOW growth path (a tail of people the user no longer
 * talks to) but cannot bound the fast one: a peer's advertised manifest is the
 * only thing driving what this device pulls and re-advertising fresh hashes is
 * cheap, so a hostile peer could stream new clips in indefinitely — silently,
 * since synced clips have no per-clip UI, and age collects nothing when they are
 * all brand new. Own clips are exempt from both passes.
 */
export const MAX_SYNCED_CACHE_BYTES = 256 * 1024 * 1024;

/**
 * 'air-horn_02.wav' -> 'Air Horn 02' — a cosmetic display-name guess, not a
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

/**
 * The group list out of a parsed manifest file, whichever key it was written
 * under. Groups were called categories until 0.6.4, and nothing else in the file
 * identifies its vintage.
 *
 * Pulled out here rather than left inline in loadManifest because it is the one
 * expression standing between an existing library and being silently emptied:
 * the loader treats a non-array as "unreadable manifest" and starts over. Null
 * when neither key holds an array, which IS that unreadable case.
 */
export function readManifestGroups(parsed: unknown): unknown[] | null {
  const p = parsed as { groups?: unknown; categories?: unknown } | null;
  if (Array.isArray(p?.groups)) return p.groups;
  if (Array.isArray(p?.categories)) return p.categories;
  return null;
}

/**
 * Reads `shared: true` off the RAW parsed groups — before
 * `normalizeGroupEntry` drops the field — so a library written when sharing
 * was whole-group keeps advertising exactly what it did before the upgrade.
 * Same raw-vs-merged shape as settings' `migrateLegacySettings`, and for the
 * same reason: once normalization erases the old field there is nothing left to
 * migrate from. Ungrouped is added when the raw list has no row for it,
 * mirroring the `shared: true` the seeded Ungrouped row used to carry.
 */
export function legacySharedGroupIds(rawGroups: unknown): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(rawGroups)) return ids.add(UNGROUPED_GROUP_ID);
  let sawUngrouped = false;
  for (const entry of rawGroups) {
    const c = entry as { id?: unknown; shared?: unknown } | null;
    if (!c || typeof c !== 'object' || typeof c.id !== 'string') continue;
    if (c.id === UNGROUPED_GROUP_ID) sawUngrouped = true;
    if (c.shared === true) ids.add(c.id);
  }
  if (!sawUngrouped) ids.add(UNGROUPED_GROUP_ID);
  return ids;
}

/**
 * Null = drop the entry; an invalid or legacy shape is dropped, not migrated.
 * Three exceptions, all because the clip shouldn't disappear over a schema
 * change: a pre-rename `categoryId` is read as `groupId`, a legacy
 * `groupId: null` moves onto the reserved Ungrouped id, and a missing `shared`
 * inherits its group's old whole-group flag via `legacyShared`. Self-erasing —
 * the next persist writes the current shape.
 */
export function normalizeManifestEntry(
  value: unknown,
  legacyShared: ReadonlySet<string> = new Set(),
): SoundboardLibraryClip | null {
  const v = value as (Partial<SoundboardLibraryClip> & { categoryId?: string | null }) | null;
  // Groups were called categories until 0.6.4. Read the old key rather than
  // rejecting on it: this validator DROPS anything off-shape, so a rename with
  // no fallback here would silently delete every clip in an existing library.
  // `!== undefined`, not `??`: an entry carrying NEITHER key is still dropped,
  // exactly as before — only the key's name is forgiving, not its absence.
  const rawGroupId = v?.groupId !== undefined ? v.groupId : v?.categoryId;
  if (
    !v ||
    typeof v !== 'object' ||
    typeof v.hash !== 'string' ||
    typeof v.name !== 'string' ||
    typeof v.durationMs !== 'number' ||
    typeof v.sizeBytes !== 'number' ||
    (typeof rawGroupId !== 'string' && rawGroupId !== null)
  ) {
    return null;
  }
  const { hash, name, durationMs, sizeBytes } = v;
  const resolvedGroupId = rawGroupId ?? UNGROUPED_GROUP_ID;
  const entry: SoundboardLibraryClip = {
    hash,
    name,
    durationMs,
    sizeBytes,
    groupId: resolvedGroupId,
    shared: typeof v.shared === 'boolean' ? v.shared : legacyShared.has(resolvedGroupId),
  };
  // Validated but NEVER a rejection reason: dropping a whole entry over a
  // cosmetic field would silently delete the user's clip, and a manifest written
  // before icons existed has no key at all.
  const icon = sanitizeSoundboardIcon(v.icon);
  const color = sanitizeAccentColor(v.color);
  let result = entry;
  if (icon) result = { ...result, icon };
  if (color) result = { ...result, color };
  return result;
}

/**
 * The FIRST-RUN library: one group so a new user has somewhere to drop a
 * sound. Deliberately not an invariant anyone re-applies on load — zero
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
  // A legacy `shared` is dropped here, not read — legacySharedGroupIds took
  // it off the raw object before this ran.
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
 * A hash already present is a silent no-op. `shared` is the caller's decision
 * (see `defaultSharedForGroup`), already cap-checked — landing a clip
 * INACTIVE is always legal, so this never fails on the active cap.
 */
export function addManifestClip(
  manifest: SoundboardLibraryClip[],
  clip: { hash: string; name: string; durationMs: number; sizeBytes: number },
  maxClips: number = MAX_LOCAL_SOUNDBOARD_CLIPS,
  groupId: string = UNGROUPED_GROUP_ID,
  shared = false,
): { manifest: SoundboardLibraryClip[]; changed: boolean; error?: 'cap' } {
  if (manifest.some((c) => c.hash === clip.hash)) return { manifest, changed: false };
  if (manifest.length >= maxClips) return { manifest, changed: false, error: 'cap' };
  return { manifest: [...manifest, { ...clip, groupId, shared }], changed: true };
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
 * Two shapes, decided by whether anything would survive.
 *
 * With other groups present, this is the ordinary case: the row goes and its
 * clips cascade to the FIRST surviving group, so deleting a group never
 * destroys sounds. Any group can be deleted this way, the reserved one
 * included — once a second exists it is just another group.
 *
 * Deleting the LAST one has nowhere to cascade to, so its clips go with it and
 * the library is left with no groups at all — a legal state the user leaves
 * by adding one. `removed` names the clips whose cache files the caller must
 * unlink: this is the one path that deletes clips without going through
 * `removeClip`, and without it their bytes would sit in the cache looking like
 * peer-synced clips until the 30-day sweep collected them.
 */
export function deleteGroup(
  clips: SoundboardLibraryClip[],
  groups: SoundboardGroup[],
  id: string,
): { clips: SoundboardLibraryClip[]; groups: SoundboardGroup[]; removed: string[] } {
  if (!groups.some((c) => c.id === id)) return { clips, groups, removed: [] };

  const survivors = groups.filter((c) => c.id !== id);
  if (survivors.length === 0) {
    return { clips: [], groups: [], removed: clips.map((c) => c.hash) };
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
  hash: string,
  icon: unknown,
): SoundboardLibraryClip[] | null {
  if (!clips.some((c) => c.hash === hash)) return null;
  const clearing = icon === null;
  const resolved = clearing ? undefined : sanitizeSoundboardIcon(icon);
  if (!clearing && !resolved) return null;
  return clips.map((c) => {
    if (c.hash !== hash) return c;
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
  hash: string,
  color: unknown,
): SoundboardLibraryClip[] | null {
  if (!clips.some((c) => c.hash === hash)) return null;
  const clearing = color === null || color === '';
  const resolved = clearing ? undefined : sanitizeAccentColor(color);
  if (!clearing && !resolved) return null;
  return clips.map((c) => {
    if (c.hash !== hash) return c;
    if (!resolved) {
      const next = { ...c };
      delete next.color;
      return next;
    }
    return { ...c, color: resolved };
  });
}

/**
 * One clip, all or nothing — unlike the group arm below there is nothing to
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
  return { clips: clips.map((c) => (c.hash === hash ? { ...c, shared } : c)) };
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
 *   group occupies, so it is the one signal the user controls — a base group
 *   kept at the top is evicted LAST, and in the usual shape never at all.
 *
 * The clicked group is expressed intent and what was already on is not, so this
 * honours the click in full at the smallest cost to prior state. The one case it
 * cannot save is a base group that is the only thing left to take.
 */
export function makeRoomForGroup(
  clips: SoundboardLibraryClip[],
  groups: readonly SoundboardGroup[],
  groupId: string,
): SoundboardLibraryClip[] {
  const activeIn = (id: string): number =>
    clips.reduce((n, c) => (c.groupId === id && c.shared ? n + 1 : n), 0);
  const needed = clips.reduce((n, c) => (c.groupId === groupId && !c.shared ? n + 1 : n), 0);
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
  return clips.map((c) => (evict.has(c.groupId) && c.shared ? { ...c, shared: false } : c));
}

/**
 * The bulk arm of the same switch: one call rewrites every clip in the
 * group, so a "share all of these" click stays ONE persist and ONE
 * space-wide manifest broadcast rather than one per clip.
 *
 * **It FILLS rather than refuses.** More clips than free slots activates as
 * many as fit, in list order, and leaves the group Partial — refusing
 * outright made a large group's button simply dead, when turning twelve of
 * its clips on by hand was already allowed one switch at a time. `skipped` is
 * all a caller needs to explain the outcome; there is no failure mode left.
 */
export function setGroupShared(
  clips: SoundboardLibraryClip[],
  groupId: string,
  shared: boolean,
): { clips: SoundboardLibraryClip[]; skipped: number } {
  if (!shared) {
    return { clips: clips.map((c) => (c.groupId === groupId ? { ...c, shared: false } : c)), skipped: 0 };
  }
  let slots = remainingActiveSlots(clips);
  let skipped = 0;
  const next = clips.map((c) => {
    if (c.groupId !== groupId || c.shared) return c;
    if (slots === 0) {
      skipped += 1;
      return c;
    }
    slots -= 1;
    return { ...c, shared: true };
  });
  return { clips: next, skipped };
}


// The cache holds two populations with very different lifetimes: the user's own
// clips (manifest-backed, capped, user-managed) and clips pulled from peers (no
// manifest entry, no UI, no deletion path of their own). Everything below keeps
// the second bounded WITHOUT a second index file to keep in sync — a file's
// mtime IS its last-used timestamp, touched on every cache read.

export interface CacheFileEntry {
  name: string;
  mtimeMs: number;
  sizeBytes: number;
}

/** The content hash a cache filename encodes, or null if it isn't a well-formed `<sha256>.mp3`. */
export function cacheFileHash(name: string): string | null {
  if (!name.endsWith(CACHE_EXT)) return null;
  return sanitizeContentHash(name.slice(0, -CACHE_EXT.length));
}

/** Both the happy path and `will-quit` clean up their own, so anything still here at startup is crash/kill debris. */
export function isCacheDebris(name: string): boolean {
  return name.startsWith(TEMP_PREFIX) || name.endsWith(PART_SUFFIX);
}

export interface CachePartition {
  /** Files backing a manifest clip — the user's own sounds, never evicted by age. */
  own: CacheFileEntry[];
  /** Manifest hashes with NO backing file (a vanished/never-written clip) — the manifest entry should be dropped. */
  missingOwnHashes: string[];
  /** Files not backing any manifest clip — pulled from peers. */
  synced: CacheFileEntry[];
  /** Crash-orphaned temp/partial files. */
  debris: CacheFileEntry[];
}

/**
 * The single place a cache filename is interpreted, shared by the startup sweep,
 * the storage readout and "clear synced" so the three can't disagree about what
 * counts as the user's own. Anything unrecognizable that ISN'T our own debris is
 * left strictly alone: a stray file in the user's userData is not ours to delete.
 */
export function partitionCache(entries: readonly CacheFileEntry[], manifestHashes: ReadonlySet<string>): CachePartition {
  const own: CacheFileEntry[] = [];
  const synced: CacheFileEntry[] = [];
  const debris: CacheFileEntry[] = [];
  const seenOwn = new Set<string>();

  for (const entry of entries) {
    const hash = cacheFileHash(entry.name);
    if (hash === null) {
      if (isCacheDebris(entry.name)) debris.push(entry);
      continue;
    }
    if (manifestHashes.has(hash)) {
      own.push(entry);
      seenOwn.add(hash);
    } else {
      synced.push(entry);
    }
  }

  return { own, missingOwnHashes: [...manifestHashes].filter((h) => !seenOwn.has(h)), synced, debris };
}

export interface CacheSweepPlan {
  /** Filenames to unlink: crash debris plus peer clips past the TTL. */
  unlink: string[];
  /** Manifest entries to drop — their cache file is gone, so they'd silently fail to play forever. */
  missingOwnHashes: string[];
}

/** mtime is the last-used timestamp, so the coldest go first and anything in active rotation survives. Own clips are never passed in. */
export function planSyncedEviction(
  synced: readonly CacheFileEntry[],
  maxBytes: number = MAX_SYNCED_CACHE_BYTES,
): CacheFileEntry[] {
  let total = synced.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  if (total <= maxBytes) return [];
  // Coldest first; a copy, since callers pass their own arrays.
  const byAge = [...synced].sort((a, b) => a.mtimeMs - b.mtimeMs);
  const evict: CacheFileEntry[] = [];
  for (const entry of byAge) {
    if (total <= maxBytes) break;
    evict.push(entry);
    total -= entry.sizeBytes;
  }
  return evict;
}

/**
 * Debris, then synced clips past the TTL, then — if the bucket is STILL over
 * MAX_SYNCED_CACHE_BYTES — its coldest entries until it fits. Both passes are
 * needed: they catch a slow tail of stale clips and a fast flood of fresh ones
 * respectively. Own clips are exempt from both, however old or large.
 */
export function planCacheSweep(
  entries: readonly CacheFileEntry[],
  manifestHashes: ReadonlySet<string>,
  now: number,
  ttlMs: number = SYNCED_CLIP_TTL_MS,
  maxSyncedBytes: number = MAX_SYNCED_CACHE_BYTES,
): CacheSweepPlan {
  const { missingOwnHashes, synced, debris } = partitionCache(entries, manifestHashes);
  const stale = synced.filter((entry) => now - entry.mtimeMs > ttlMs);
  // Size-cap the survivors only, so a clip isn't counted for eviction twice.
  const staleNames = new Set(stale.map((entry) => entry.name));
  const overflow = planSyncedEviction(
    synced.filter((entry) => !staleNames.has(entry.name)),
    maxSyncedBytes,
  );
  return {
    unlink: [...debris, ...stale, ...overflow].map((entry) => entry.name),
    missingOwnHashes,
  };
}
