import type { SoundboardCategory, SoundboardClipMeta, SoundboardLibraryClip } from './protocol';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from './sanitize';

/**
 * The single source of truth for the active-clip cap math, shared by the
 * main-process library (which enforces it on every mutation) and the renderer
 * (which proactively disables actions that would violate it), so the two can
 * never disagree. Sharing is per-clip; a category is order plus a bulk toggle,
 * which is why the whole gate here is ONE number (`remainingActiveSlots`)
 * rather than a check for sharing and another for moving.
 */

/** Enforced on ingest, never wire-visible. */
export const MAX_LOCAL_SOUNDBOARD_CLIPS = 200;

/**
 * Local-only (organization), not wire-enforced. MAX_ACTIVE_SOUNDBOARD_CLIPS is
 * already the bound on what reaches peers, since at most that many categories
 * can hold an active clip.
 */
export const MAX_SOUNDBOARD_CATEGORIES_TOTAL = 16;

/**
 * The id and name a library is seeded with on FIRST RUN — nothing more. There is
 * no permanent category and no minimum: every row is renameable, reorderable and
 * deletable, and deleting the last one leaves the library with none until the
 * user adds one. The id is not a valid randomUUID shape, so it can never collide
 * with a user-created one.
 */
export const UNCATEGORIZED_CATEGORY_ID = 'uncategorized';
export const DEFAULT_CATEGORY_NAME = 'Uncategorized';

/**
 * **Order is part of the contract, not an implementation detail.** Ordered by
 * category position, then clip position within it — exactly what the Settings
 * sounds manager renders. Positional trigger bindings index into this, so
 * "position 5" must mean the 5th clip the user can SEE; a flat filter over the
 * global clip array can interleave categories depending on ingest order and
 * would make the whole feature unpredictable. It is also why category order is
 * user-controllable: it decides which block of positions each occupies, and —
 * since peers see one flat list per owner — the order they read it in.
 */
export function activeClips(
  clips: readonly SoundboardLibraryClip[],
  categories: readonly SoundboardCategory[],
): SoundboardLibraryClip[] {
  const out: SoundboardLibraryClip[] = [];
  for (const category of categories) {
    for (const clip of clips) {
      if (clip.shared && clip.categoryId === category.id) out.push(clip);
    }
  }
  return out;
}

/**
 * Deliberately category-free: only ORDER needs categories, and a count doesn't.
 * That asymmetry is the whole reason a move can't breach the cap any more.
 */
function activeClipCount(clips: readonly SoundboardLibraryClip[]): number {
  return clips.reduce((n, c) => (c.shared ? n + 1 : n), 0);
}

/** An IPC payload shape, never a wire message; here so preload and the renderer share one definition. */
export interface SoundboardStorageStats {
  /** This user's own clips — bounded by MAX_LOCAL_SOUNDBOARD_CLIPS. */
  ownBytes: number;
  /** Clips pulled from peers — bounded only by the sweep's TTL, the size cap and the manual clear. */
  syncedBytes: number;
  syncedCount: number;
}

/** Built on `activeClips` so peers receive the same category-grouped ordering the owner sees. */
export function deriveSharedClipMeta(
  clips: readonly SoundboardLibraryClip[],
  categories: readonly SoundboardCategory[],
): SoundboardClipMeta[] {
  const byId = new Map(categories.map((c) => [c.id, c] as const));
  const out: SoundboardClipMeta[] = [];
  for (const clip of activeClips(clips, categories)) {
    // Unreachable — activeClips only yields shared clips whose category exists
    // — but typed defensively rather than asserted non-null.
    const name = byId.get(clip.categoryId)?.name;
    if (!name) continue;
    const meta: SoundboardClipMeta = {
      hash: clip.hash,
      name: clip.name,
      durationMs: clip.durationMs,
      sizeBytes: clip.sizeBytes,
      category: name,
    };
    // Conditional rather than `icon: clip.icon`, so a clip with no icon or
    // colour advertises no key at all — matching what an older client sends.
    out.push({ ...meta, ...(clip.icon ? { icon: clip.icon } : {}), ...(clip.color ? { color: clip.color } : {}) });
  }
  return out;
}

/**
 * Free slots under the cap. The gate is a COUNT, not a yes/no, because the
 * category bulk toggle fills as many as fit rather than refusing outright —
 * "activate these twelve" with three slots left is a partial success, not an
 * error. Callers that can only activate one thing just test `> 0`.
 */
export function remainingActiveSlots(clips: readonly SoundboardLibraryClip[]): number {
  return Math.max(0, MAX_ACTIVE_SOUNDBOARD_CLIPS - activeClipCount(clips));
}

/** What the sounds manager's category button shows, and what its click flips. */
export type CategoryShareState = 'all' | 'partial' | 'none' | 'empty';

export function categoryShareState(
  clips: readonly SoundboardLibraryClip[],
  categoryId: string,
): CategoryShareState {
  let total = 0;
  let shared = 0;
  for (const clip of clips) {
    if (clip.categoryId !== categoryId) continue;
    total += 1;
    if (clip.shared) shared += 1;
  }
  if (total === 0) return 'empty';
  if (shared === 0) return 'none';
  return shared === total ? 'all' : 'partial';
}

/**
 * A newly ingested clip inherits its destination rather than defaulting flat:
 * dropping a file into a category the user deliberately switched off should not
 * quietly put a live clip in it, while the common case (the default
 * Uncategorized row, or any category already sharing something) must stay
 * "drag it in and peers hear it". An empty category yields active, which is
 * what makes a first-ever sound work with no second switch to find.
 */
export function defaultSharedForCategory(
  clips: readonly SoundboardLibraryClip[],
  categoryId: string,
): boolean {
  const state = categoryShareState(clips, categoryId);
  return state !== 'none';
}

/**
 * The category every active clip belongs to, or null when they span several (or
 * there are none) — what the panel's bank chips render as selected.
 *
 * Deliberately NOT `categoryShareState === 'all'`: a 30-clip category that filled
 * the 25 slots reads `'partial'` and is still exactly the bank in use. The
 * question here is which category the ACTIVE SET came from, which is a different
 * one from whether a category is fully active.
 *
 * Derived on every read rather than stored, so it follows a bulk toggle, a
 * single clip switched off, and a move between categories for free — there is no
 * "current bank" to keep in sync with the clips.
 */
export function activeCategoryId(clips: readonly SoundboardLibraryClip[]): string | null {
  let found: string | null = null;
  for (const clip of clips) {
    if (!clip.shared) continue;
    if (found === null) found = clip.categoryId;
    else if (found !== clip.categoryId) return null;
  }
  return found;
}
