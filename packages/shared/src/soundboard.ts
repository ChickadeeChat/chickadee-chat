import type { SoundboardCategory, SoundboardClipMeta, SoundboardLibraryClip } from './protocol';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, MAX_SHARED_SOUNDBOARD_CATEGORIES } from './sanitize';

/**
 * The single source of truth for the category cap math, shared by the
 * main-process library (which enforces it on every mutation) and the renderer
 * (which proactively disables actions that would violate it), so the two can
 * never disagree. Sharing is whole-category, not per-clip.
 */

/** Enforced on ingest, never wire-visible. */
export const MAX_LOCAL_SOUNDBOARD_CLIPS = 50;

/** Local-only (organization), not wire-enforced. */
export const MAX_SOUNDBOARD_CATEGORIES_TOTAL = 16;

/**
 * The permanent category every library is seeded with. A genuine row —
 * renameable, shareable, the default ingest target — except it can never be
 * deleted, so there is always somewhere to land a clip. Not a valid randomUUID
 * shape, so it can never collide with a user-created id.
 */
export const UNCATEGORIZED_CATEGORY_ID = 'uncategorized';

export function sharedCategoryIds(categories: readonly SoundboardCategory[]): Set<string> {
  return new Set(categories.filter((c) => c.shared).map((c) => c.id));
}

/**
 * **Order is part of the contract, not an implementation detail.** Ordered by
 * category position, then clip position within it — exactly what the Settings
 * sounds manager renders. Positional trigger bindings index into this, so
 * "position 5" must mean the 5th clip the user can SEE; a flat filter over the
 * global clip array can interleave two shared categories depending on ingest
 * order and would make the whole feature unpredictable. It is also why category
 * order is user-controllable: with two categories shared, category order decides
 * which block of positions each occupies.
 */
export function activeClips(
  clips: readonly SoundboardLibraryClip[],
  categories: readonly SoundboardCategory[],
): SoundboardLibraryClip[] {
  const out: SoundboardLibraryClip[] = [];
  for (const category of categories) {
    if (!category.shared) continue;
    for (const clip of clips) {
      if (clip.categoryId === category.id) out.push(clip);
    }
  }
  return out;
}

export interface SoundboardStats {
  activeClipCount: number;
  sharedCategoryCount: number;
}

/** An IPC payload shape, never a wire message; here so preload and the renderer share one definition. */
export interface SoundboardStorageStats {
  /** This user's own clips — bounded by MAX_LOCAL_SOUNDBOARD_CLIPS. */
  ownBytes: number;
  /** Clips pulled from peers — bounded only by the sweep's TTL, the size cap and the manual clear. */
  syncedBytes: number;
  syncedCount: number;
}

export function computeSoundboardStats(
  clips: readonly SoundboardLibraryClip[],
  categories: readonly SoundboardCategory[],
): SoundboardStats {
  return {
    activeClipCount: activeClips(clips, categories).length,
    sharedCategoryCount: categories.filter((c) => c.shared).length,
  };
}

/** Built on `activeClips` so peers receive the same category-grouped ordering the owner sees. */
export function deriveSharedClipMeta(
  clips: readonly SoundboardLibraryClip[],
  categories: readonly SoundboardCategory[],
): SoundboardClipMeta[] {
  const byId = new Map(categories.map((c) => [c.id, c] as const));
  const out: SoundboardClipMeta[] = [];
  for (const clip of activeClips(clips, categories)) {
    // Unreachable — activeClips only yields clips whose category exists and is
    // shared — but typed defensively rather than asserted non-null.
    const name = byId.get(clip.categoryId)?.name;
    if (!name) continue;
    const meta: SoundboardClipMeta = {
      hash: clip.hash,
      name: clip.name,
      durationMs: clip.durationMs,
      sizeBytes: clip.sizeBytes,
      category: name,
    };
    // Conditional rather than `icon: clip.icon`, so a clip with no icon
    // advertises no key at all — matching what a pre-icon client sends.
    out.push(clip.icon ? { ...meta, icon: clip.icon } : meta);
  }
  return out;
}

export type SoundboardCapError = 'too-many-shared-categories' | 'too-many-active-clips';

/** Simulates the flip: the category must not push either cap past its limit. */
export function canShareCategory(
  clips: readonly SoundboardLibraryClip[],
  categories: readonly SoundboardCategory[],
  categoryId: string,
): { ok: true } | { ok: false; reason: SoundboardCapError } {
  const target = categories.find((c) => c.id === categoryId);
  if (!target || target.shared) return { ok: true };

  const currentSharedCount = categories.filter((c) => c.shared).length;
  if (currentSharedCount >= MAX_SHARED_SOUNDBOARD_CATEGORIES) {
    return { ok: false, reason: 'too-many-shared-categories' };
  }

  const currentActive = activeClips(clips, categories).length;
  const thisCategoryClipCount = clips.filter((c) => c.categoryId === categoryId).length;
  if (currentActive + thisCategoryClipCount > MAX_ACTIVE_SOUNDBOARD_CLIPS) {
    return { ok: false, reason: 'too-many-active-clips' };
  }

  return { ok: true };
}

/**
 * Only the DESTINATION matters — leaving a shared category, or moving between
 * two unshared ones, can only hold or lower the active total. A move can never
 * trip the category-COUNT cap either, since it creates no category. Doubles as
 * the gate for landing a brand-new clip: an unknown `hash` simply isn't found in
 * `clips`, which is equivalent to "not already counted".
 */
export function canMoveClipToCategory(
  clips: readonly SoundboardLibraryClip[],
  categories: readonly SoundboardCategory[],
  hash: string,
  categoryId: string,
): { ok: true } | { ok: false; reason: 'too-many-active-clips' } {
  const dest = categories.find((c) => c.id === categoryId);
  if (!dest || !dest.shared) return { ok: true };

  const clip = clips.find((c) => c.hash === hash);
  const alreadyCounted = clip?.categoryId === categoryId;
  if (alreadyCounted) return { ok: true };

  const currentActive = activeClips(clips, categories).length;
  if (currentActive + 1 > MAX_ACTIVE_SOUNDBOARD_CLIPS) {
    return { ok: false, reason: 'too-many-active-clips' };
  }
  return { ok: true };
}
