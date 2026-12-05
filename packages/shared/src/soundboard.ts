import type { SoundboardGroup, SoundboardClipMeta, SoundboardLibraryClip, SoundboardTrimRange } from './protocol';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from './soundboardSanitize';

/**
 * The single source of truth for the active-clip cap math, shared by the
 * main-process library (which enforces it on every mutation) and the renderer
 * (which proactively disables actions that would violate it), so the two can
 * never disagree. Sharing is per-clip; a group is order plus a bulk toggle,
 * which is why the whole gate here is ONE number (`remainingActiveSlots`)
 * rather than a check for sharing and another for moving.
 */

/** Enforced on ingest, never wire-visible. */
export const MAX_LOCAL_SOUNDBOARD_CLIPS = 200;

/**
 * Local-only (organization), not wire-enforced. MAX_ACTIVE_SOUNDBOARD_CLIPS is
 * already the bound on what reaches peers, since at most that many groups
 * can hold an active clip.
 */
export const MAX_SOUNDBOARD_GROUPS_TOTAL = 16;

/**
 * The id and name a library is seeded with on FIRST RUN: nothing more. There is
 * no permanent group and no minimum: every row is renameable, reorderable and
 * deletable, and deleting the last one leaves the library with none until the
 * user adds one. The id is not a valid randomUUID shape, so it can never collide
 * with a user-created one.
 */
export const UNGROUPED_GROUP_ID = 'uncategorized';
export const DEFAULT_GROUP_NAME = 'Ungrouped';

/**
 * **Order is part of the contract, not an implementation detail.** Ordered by
 * group position, then clip position within it: exactly what the Settings
 * sounds manager renders. Positional trigger bindings index into this, so
 * "position 5" must mean the 5th clip the user can SEE; a flat filter over the
 * global clip array can interleave groups depending on ingest order and
 * would make the whole feature unpredictable. It is also why group order is
 * user-controllable: it decides which block of positions each occupies, and,
 * since peers see one flat list per owner: the order they read it in.
 */
export function activeClips(
  clips: readonly SoundboardLibraryClip[],
  groups: readonly SoundboardGroup[],
): SoundboardLibraryClip[] {
  const out: SoundboardLibraryClip[] = [];
  for (const group of groups) {
    for (const clip of clips) {
      if (clip.shared && clip.groupId === group.id) out.push(clip);
    }
  }
  return out;
}

/**
 * Deliberately group-free: only ORDER needs groups, and a count doesn't.
 * That asymmetry is the whole reason a move can't breach the cap any more.
 */
function activeClipCount(clips: readonly SoundboardLibraryClip[]): number {
  return clips.reduce((n, c) => (c.shared ? n + 1 : n), 0);
}

/** An IPC payload shape, never a wire message: the owned library, clips and groups as one value. */
export interface SoundboardLibrary {
  clips: SoundboardLibraryClip[];
  groups: SoundboardGroup[];
}

/** Every edit the renderer makes to the library. Main applies each as one pure step, then commits once. */
export type SoundboardLibraryEdit =
  | { type: 'create-group'; name: string }
  | { type: 'rename-group'; id: string; name: string }
  | { type: 'delete-group'; id: string; withClips?: boolean }
  | { type: 'reorder-group'; id: string; beforeId: string | null }
  | { type: 'set-group-shared'; id: string; shared: boolean }
  | { type: 'set-clip-shared'; hash: string; shared: boolean }
  | { type: 'move-clip'; hash: string; groupId: string; beforeHash: string | null }
  | { type: 'rename-clip'; hash: string; name: string }
  | { type: 'set-clip-icon'; hashes: readonly string[]; icon: string | null }
  | { type: 'set-clip-color'; hashes: readonly string[]; color: string | null }
  | { type: 'remove-clip'; hash: string };

/** `skipped`: what a group activation could not fit under the cap, a partial success rather than an error. */
export interface SoundboardEditResult {
  ok: boolean;
  skipped?: number;
  error?: 'invalid' | 'too-many-groups' | 'too-many-active-clips';
}

/** What to copy out as MP3s. `synced` carries the live manifests of the peers online now: a synced clip stores no name, owner or group of its own. */
export type SoundboardExportRequest =
  | { kind: 'own' }
  | { kind: 'clip'; hash: string }
  | { kind: 'group'; groupId: string }
  | { kind: 'synced'; owners: { name: string; clips: { hash: string; name: string; group: string }[] }[] };

/** `skipped`: clips whose file could not be copied, usually a synced clip not on this device yet. */
export interface SoundboardExportResult {
  exported: number;
  skipped: number;
}

/** An IPC payload shape, never a wire message; here so preload and the renderer share one definition. */
export interface SoundboardStorageStats {
  /** This user's own clips: bounded by MAX_LOCAL_SOUNDBOARD_CLIPS. */
  ownBytes: number;
  /** Clips pulled from peers: bounded only by the sweep's TTL, the size cap and the manual clear. */
  syncedBytes: number;
  syncedCount: number;
}

/** The fill a clip's tile wears: its own colour, or in position mode its position's; undefined = none. An inactive clip (no position) has none in position mode. */
export function clipTileColor(
  clip: { color?: string },
  position: number | undefined,
  positionColors: readonly string[] | null | undefined,
): string | undefined {
  return (positionColors ? (position === undefined ? undefined : positionColors[position]) : clip.color) || undefined;
}

/**
 * Built on `activeClips` so peers receive the same group-grouped ordering the owner sees.
 *
 * `positionColors` is the per-POSITION palette, and passing one is what makes tile
 * colour positional: this list is `activeClips`, so its index IS the trigger
 * position, and no new wire field is needed for peers to see the pad layout. A
 * non-null array is the COMPLETE answer: a blank entry means no colour, never a
 * fall-back to `clip.color`, which is what makes it a mode rather than an
 * override.
 */
export function deriveSharedClipMeta(
  clips: readonly SoundboardLibraryClip[],
  groups: readonly SoundboardGroup[],
  positionColors?: readonly string[] | null,
): SoundboardClipMeta[] {
  const byId = new Map(groups.map((c) => [c.id, c] as const));
  const out: SoundboardClipMeta[] = [];
  for (const [position, clip] of activeClips(clips, groups).entries()) {
    // Unreachable: activeClips only yields shared clips whose group exists
    // but typed defensively rather than asserted non-null.
    const name = byId.get(clip.groupId)?.name;
    if (!name) continue;
    const meta: SoundboardClipMeta = {
      hash: clip.hash,
      name: clip.name,
      durationMs: clip.durationMs,
      sizeBytes: clip.sizeBytes,
      group: name,
    };
    const color = clipTileColor(clip, position, positionColors);
    // Conditional rather than `icon: clip.icon`, so a clip with no icon or
    // colour advertises no key at all, the shape the server's sanitizer relays.
    out.push({ ...meta, ...(clip.icon ? { icon: clip.icon } : {}), ...(color ? { color } : {}) });
  }
  return out;
}

/**
 * Free slots under the cap. The gate is a COUNT, not a yes/no, because the
 * group bulk toggle fills as many as fit rather than refusing outright:
 * "activate these twelve" with three slots left is a partial success, not an
 * error. Callers that can only activate one thing just test `> 0`.
 */
export function remainingActiveSlots(clips: readonly SoundboardLibraryClip[]): number {
  return Math.max(0, MAX_ACTIVE_SOUNDBOARD_CLIPS - activeClipCount(clips));
}

/** What the sounds manager's group button shows, and what its click flips. */
export type GroupShareState = 'all' | 'partial' | 'none' | 'empty';

export function groupShareState(
  clips: readonly SoundboardLibraryClip[],
  groupId: string,
): GroupShareState {
  let total = 0;
  let shared = 0;
  for (const clip of clips) {
    if (clip.groupId !== groupId) continue;
    total += 1;
    if (clip.shared) shared += 1;
  }
  if (total === 0) return 'empty';
  if (shared === 0) return 'none';
  return shared === total ? 'all' : 'partial';
}

/**
 * A newly ingested clip inherits its destination rather than defaulting flat:
 * dropping a file into a group the user deliberately switched off should not
 * quietly put a live clip in it, while the common case (the default
 * Ungrouped row, or any group already sharing something) must stay
 * "drag it in and peers hear it". An empty group yields active, which is
 * what makes a first-ever sound work with no second switch to find.
 */
export function defaultSharedForGroup(
  clips: readonly SoundboardLibraryClip[],
  groupId: string,
): boolean {
  const state = groupShareState(clips, groupId);
  return state !== 'none';
}

/**
 * `MAX_SOUNDBOARD_DURATION_MS` is the wire-side twin and must stay ahead of this
 * with its slack intact. Changing it changes which audio the hash describes, so
 * any source LONGER than the old cap re-mints its content hash: cached clips
 * are untouched, but re-ingesting such a source creates a second entry.
 */
export const MAX_CLIP_DURATION_S = 10;

/** Shorter than this, a trim is almost certainly a slipped handle rather than a sound. */
export const MIN_SOUNDBOARD_TRIM_MS = 100;

/**
 * Applied to each MOVED edge of a trim, in the clip cut and in the editor's
 * preview alike: a cut through audio that is still sounding clicks on every play.
 * Short, so a cut placed on an attack keeps it.
 */
export const SOUNDBOARD_TRIM_FADE_MS = 10;

/**
 * The one validator for a trim selection, shared by main's handler, manifest load
 * and the editor's Save gate so the three cannot disagree. Integer ms keeps the
 * cut, and so the output hash, identical for identical intent. `'full'` is
 * not a trim: selecting everything restores the original instead of re-encoding it.
 */
export function normalizeClipTrim(value: unknown, fullMs: number): SoundboardTrimRange | 'full' | null {
  const v = value as Partial<SoundboardTrimRange> | null;
  if (!v || typeof v !== 'object' || !Number.isFinite(fullMs) || fullMs <= 0) return null;
  const { startMs, endMs } = v;
  if (typeof startMs !== 'number' || typeof endMs !== 'number' || !Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return null;
  }
  const full = Math.round(fullMs);
  const start = Math.min(full, Math.max(0, Math.round(startMs)));
  const end = Math.min(full, Math.max(0, Math.round(endMs)));
  if (end - start < MIN_SOUNDBOARD_TRIM_MS) return null;
  return start === 0 && end === full ? 'full' : { startMs: start, endMs: end };
}

/** Whether saving `selection` would change nothing: the stored trim, or the full range on an untrimmed clip. */
export function isStoredTrim(clip: Pick<SoundboardLibraryClip, 'trim'>, selection: SoundboardTrimRange | 'full'): boolean {
  if (selection === 'full') return !clip.trim;
  return clip.trim?.startMs === selection.startMs && clip.trim.endMs === selection.endMs;
}

/** A natural edge keeps its own attack or tail; only an edge the cut moved is faded. */
export function trimEdgeFades(range: SoundboardTrimRange, fullMs: number): { fadeInMs: number; fadeOutMs: number } {
  return {
    fadeInMs: range.startMs > 0 ? SOUNDBOARD_TRIM_FADE_MS : 0,
    fadeOutMs: range.endMs < fullMs ? SOUNDBOARD_TRIM_FADE_MS : 0,
  };
}

