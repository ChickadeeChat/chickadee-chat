import type { SoundboardCategory, SoundboardClipMeta, SoundboardLibraryClip } from './protocol';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, MAX_SHARED_SOUNDBOARD_CATEGORIES } from './sanitize';

/**
 * Pure cap/derivation math for the soundboard category model — the single
 * source of truth shared by the main-process library (which enforces these
 * caps on every mutation) and the renderer UI (which proactively disables
 * actions that would violate them), so the two can never disagree. Sharing
 * is whole-category (SoundboardCategory.shared), not per-clip: a category's
 * clips are either all advertised to peers or none of them are.
 */

/** Ceiling on a user's total LOCAL clip count, regardless of category/shared state — enforced on ingest, never wire-visible. */
export const MAX_LOCAL_SOUNDBOARD_CLIPS = 50;

/** Ceiling on total categories a user may create, regardless of shared state — local-only (organization), not wire-enforced. */
export const MAX_SOUNDBOARD_CATEGORIES_TOTAL = 16;

/**
 * Reserved id of the permanent "Uncategorized" category every library is
 * seeded with (see main/soundboardLibraryLogic.ts's ensureUncategorizedCategory).
 * It's a genuine SoundboardCategory row — renameable, shareable, the default
 * ingest target — except it can never be deleted, so there's always at least
 * one category to land a clip in. Not a valid randomUUID shape, so it can
 * never collide with a user-created category's id.
 */
export const UNCATEGORIZED_CATEGORY_ID = 'uncategorized';

export function sharedCategoryIds(categories: readonly SoundboardCategory[]): Set<string> {
  return new Set(categories.filter((c) => c.shared).map((c) => c.id));
}

/**
 * Clips belonging to a currently-shared category — what's advertised to peers,
 * shown in the trigger popover, and (crucially) what the positional trigger
 * bindings index into.
 *
 * **Order is part of the contract, not an implementation detail.** Results are
 * ordered by category position first, then by clip position within that
 * category, which is exactly the order the Settings sounds manager renders. A
 * user binding a key to "position 5" means the 5th clip they can see, so a flat
 * filter over the global clip array — which can interleave two shared
 * categories depending on ingest order — would make the whole feature
 * unpredictable. This is also why category order is user-controllable
 * (reorderCategory): with two categories shared, category order decides which
 * block of positions each occupies.
 *
 * Cap math (`activeClips(...).length`) is unaffected by ordering.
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

/**
 * On-disk footprint of the soundboard clip cache, split by provenance —
 * surfaced in Settings so the peer-synced half isn't invisible. Local-only
 * (an IPC payload shape, never a wire message); it lives here purely so the
 * preload bridge and the renderer share one definition, like the rest of the
 * soundboard types.
 */
export interface SoundboardStorageStats {
  /** Bytes held by this user's own clips (the manifest) — bounded by MAX_LOCAL_SOUNDBOARD_CLIPS. */
  ownBytes: number;
  /** Bytes held by clips pulled from peers — unbounded except by the sweep's TTL and the manual clear. */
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

/**
 * The wire manifest to advertise: only clips in shared categories, each
 * carrying its category's display name. Built on `activeClips` so peers receive
 * the same category-grouped ordering the owner sees, rather than a global-array
 * order that could interleave two shared categories.
 */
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
    // Conditional rather than `icon: clip.icon` so a clip with no icon
    // advertises no key at all, matching what a pre-icon client sends.
    out.push(clip.icon ? { ...meta, icon: clip.icon } : meta);
  }
  return out;
}

export type SoundboardCapError = 'too-many-shared-categories' | 'too-many-active-clips';

/**
 * Would sharing `categoryId` (currently unshared) violate either cap?
 * Simulates the flip: the category itself must not push shared-category
 * count past MAX_SHARED_SOUNDBOARD_CATEGORIES, and its clips must not push
 * the active-clip total past MAX_ACTIVE_SOUNDBOARD_CLIPS.
 */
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
 * Would moving (or freshly adding) `hash` into `categoryId` violate the
 * active-clip cap? Only the destination matters — leaving a shared category
 * or moving between two unshared categories can only hold or decrease the
 * active total, never increase it. A move can never trip the
 * shared-category-COUNT cap (it never creates or removes a category). Also
 * doubles as the gate for landing a brand-new clip directly in a category
 * (e.g. via that category's own "Add Sound" button): `hash` simply won't be
 * found in `clips` yet, which is equivalent to "not already counted".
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
