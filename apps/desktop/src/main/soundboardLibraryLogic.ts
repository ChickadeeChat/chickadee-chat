import type { SoundboardCategory, SoundboardLibraryClip } from '@chickadee/shared';
import {
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  MAX_SOUNDBOARD_CATEGORIES_TOTAL,
  MAX_SOUNDBOARD_CATEGORY_NAME_LEN,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  UNCATEGORIZED_CATEGORY_ID,
  canMoveClipToCategory,
  canShareCategory,
  clampString,
  sanitizeAccentColor,
  sanitizeSoundboardHash,
  sanitizeSoundboardIcon,
} from '@chickadee/shared';

/**
 * Pure decision logic for the soundboard manifest — kept free of any
 * `electron`/filesystem import (mirrors windowSize.ts/hotkeyLogic.ts) so it's
 * unit-testable without mocking Electron; soundboardLibrary.ts owns the
 * ffmpeg/IPC wiring and calls into these. The active-clip/shared-category cap
 * math itself lives in @chickadee/shared's soundboard.ts (canShareCategory /
 * canMoveClipToCategory) so this file and the renderer's proactive-disable
 * UI can never disagree — this file only owns persistence-shape validation
 * and the mutations that delegate to those cap checks.
 */

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.webm',
]);

/** Extension every cached clip is stored under — see soundboardTranscode.ts for why it's MP3, not Ogg. */
export const CACHE_EXT = '.mp3';

/** Prefix of an ingest's in-progress transcode output (soundboardLibrary.ts's ingestPickedFile). */
const TEMP_PREFIX = '.tmp-';

/** Suffix of a P2P receive's in-progress partial file. */
const PART_SUFFIX = '.part';

/**
 * How long a peer-synced clip survives without being read before the startup
 * sweep drops it. Peer clips are the only unbounded thing in the cache: a
 * user's own library is hard-capped at MAX_LOCAL_SOUNDBOARD_CLIPS, but every
 * distinct clip anyone in any room ever shares lands here permanently
 * otherwise — invisible, since synced clips are deliberately NOT in the
 * manifest (they're not the user's own sounds). Eviction is safe by
 * construction: a dropped clip re-syncs automatically and silently the next
 * time a peer advertises it, at ~88KB, so the worst case of too-short a TTL
 * is one cheap refetch, not lost data.
 */
export const SYNCED_CLIP_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Hard ceiling on the peer-synced half of the cache. The TTL above bounds the
 * SLOW growth path (a long tail from people the user no longer talks to), but
 * it can't bound the fast one: a peer's advertised manifest is the only thing
 * driving what this device pulls, and re-advertising fresh hashes is cheap, so
 * a hostile peer could otherwise stream new ~88KB clips into userData
 * indefinitely — silently, since synced clips have no per-clip UI. Age alone
 * never collects those; they're all brand new.
 *
 * 256 MB is ~3000 distinct clips, far past any realistic honest usage, so a
 * normal user never reaches it and an abusive peer is capped at a nuisance.
 * Own clips are exempt (the manifest protects them) exactly as with the TTL.
 */
export const MAX_SYNCED_CACHE_BYTES = 256 * 1024 * 1024;

/** 'air-horn_02.wav' -> 'Air Horn 02' — a cosmetic display-name guess, not a slug/identity. */
export function deriveClipName(filename: string): string {
  const base = filename.replace(/\.[^./\\]+$/, '');
  const words = base.replace(/[_-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'Sound';
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

// --- Manifest decisions (one entry per content hash) ---
//
// The manifest invariant is ONE entry per hash: hashes are the clip identity
// everywhere downstream (React keys, remove-by-hash IPC, P2P sync planning),
// so re-adding content that's already in the library is a silent no-op
// rather than minting a duplicate row.

/**
 * Validate one persisted manifest entry against the current schema.
 * Null = drop the entry (an invalid/legacy shape is simply dropped, not
 * migrated — this is also what makes an old pre-category manifest entry,
 * which has no `categoryId` field, disappear cleanly on load). A legacy
 * `categoryId: null` (from before Uncategorized became a real category) is
 * the one shape that IS migrated forward, onto the reserved Uncategorized id
 * — the clip itself shouldn't disappear just because the schema evolved.
 */
export function normalizeManifestEntry(value: unknown): SoundboardLibraryClip | null {
  const v = value as Partial<SoundboardLibraryClip> | null;
  if (
    !v ||
    typeof v !== 'object' ||
    typeof v.hash !== 'string' ||
    typeof v.name !== 'string' ||
    typeof v.durationMs !== 'number' ||
    typeof v.sizeBytes !== 'number' ||
    (typeof v.categoryId !== 'string' && v.categoryId !== null)
  ) {
    return null;
  }
  const { hash, name, durationMs, sizeBytes, categoryId } = v;
  const entry: SoundboardLibraryClip = {
    hash,
    name,
    durationMs,
    sizeBytes,
    categoryId: categoryId ?? UNCATEGORIZED_CATEGORY_ID,
  };
  // Icon is validated but NEVER a rejection reason: this function destructures
  // and rebuilds, so an unrecognized icon simply doesn't survive the rebuild.
  // Dropping the whole entry over a cosmetic field would silently delete the
  // user's clip — and a manifest written before icons existed has no key at all.
  const icon = sanitizeSoundboardIcon(v.icon);
  const color = sanitizeAccentColor(v.color);
  let result = entry;
  if (icon) result = { ...result, icon };
  if (color) result = { ...result, color };
  return result;
}

/**
 * Guarantee the permanent Uncategorized category exists — called once after
 * loading persisted categories (covers both a brand-new library with none
 * yet, and an existing one predating this category's introduction). Placed
 * first so it renders first in the sounds manager, right below "Add
 * category". A no-op if already present (e.g. every subsequent load).
 */
export function ensureUncategorizedCategory(categories: SoundboardCategory[]): SoundboardCategory[] {
  if (categories.some((c) => c.id === UNCATEGORIZED_CATEGORY_ID)) return categories;
  return [{ id: UNCATEGORIZED_CATEGORY_ID, name: 'Uncategorized', shared: true }, ...categories];
}

/**
 * Validate one persisted category entry against the current schema. Null =
 * drop the entry. An empty/whitespace-only name is treated as invalid —
 * dropping the category also orphans its clips, which `reconcileOrphanCategories`
 * cleans up right after this runs at load time.
 */
export function normalizeCategoryEntry(value: unknown): SoundboardCategory | null {
  const v = value as Partial<SoundboardCategory> | null;
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || typeof v.name !== 'string' || typeof v.shared !== 'boolean') {
    return null;
  }
  const name = clampString(v.name, MAX_SOUNDBOARD_CATEGORY_NAME_LEN);
  if (!name) return null;
  return { id: v.id, name, shared: v.shared };
}

/**
 * Reset any clip's `categoryId` that no longer matches a surviving category
 * (e.g. the category row failed validation and was dropped) back to
 * Uncategorized — corrupted category metadata shouldn't destroy the clip
 * itself, unlike a corrupted clip entry which normalizeManifestEntry drops
 * outright. Assumes `categories` already includes Uncategorized (call after
 * ensureUncategorizedCategory), so the fallback always resolves.
 */
export function reconcileOrphanCategories(
  clips: SoundboardLibraryClip[],
  categories: SoundboardCategory[],
): SoundboardLibraryClip[] {
  const ids = new Set(categories.map((c) => c.id));
  return clips.map((c) => (ids.has(c.categoryId) ? c : { ...c, categoryId: UNCATEGORIZED_CATEGORY_ID }));
}

/**
 * Add a freshly-ingested clip to the manifest unless its hash is already
 * present (re-adding the "same" content shouldn't create a second library
 * row) or the local library is already at capacity. Lands in `categoryId`
 * (the Uncategorized default, or whichever category's own "Add Sound"
 * button was used) — caller is responsible for cap-checking a shared target
 * via canMoveClipToCategory first, same gate a drag-move uses.
 */
export function addManifestClip(
  manifest: SoundboardLibraryClip[],
  clip: { hash: string; name: string; durationMs: number; sizeBytes: number },
  maxClips: number = MAX_LOCAL_SOUNDBOARD_CLIPS,
  categoryId: string = UNCATEGORIZED_CATEGORY_ID,
): { manifest: SoundboardLibraryClip[]; changed: boolean; error?: 'cap' } {
  if (manifest.some((c) => c.hash === clip.hash)) return { manifest, changed: false };
  if (manifest.length >= maxClips) return { manifest, changed: false, error: 'cap' };
  return { manifest: [...manifest, { ...clip, categoryId }], changed: true };
}

// --- Category decisions ---

/**
 * Create a new, initially-unshared category. Rejects an empty/whitespace-only
 * name or once the total-category ceiling is reached (organization headroom,
 * unrelated to the much smaller shared/active caps).
 */
export function createCategory(
  categories: SoundboardCategory[],
  id: string,
  name: unknown,
  maxCategories: number = MAX_SOUNDBOARD_CATEGORIES_TOTAL,
): { categories: SoundboardCategory[]; category: SoundboardCategory } | { error: 'invalid-name' | 'too-many-categories' } {
  const clamped = clampString(name, MAX_SOUNDBOARD_CATEGORY_NAME_LEN);
  if (!clamped) return { error: 'invalid-name' };
  if (categories.length >= maxCategories) return { error: 'too-many-categories' };
  const category: SoundboardCategory = { id, name: clamped, shared: false };
  return { categories: [...categories, category], category };
}

/** Rename a category. Null = rejected (unknown id, or empty/whitespace-only name). */
export function renameCategory(categories: SoundboardCategory[], id: string, name: unknown): SoundboardCategory[] | null {
  const clamped = clampString(name, MAX_SOUNDBOARD_CATEGORY_NAME_LEN);
  if (!clamped) return null;
  if (!categories.some((c) => c.id === id)) return null;
  return categories.map((c) => (c.id === id ? { ...c, name: clamped } : c));
}

/**
 * Delete a category, cascading its member clips to Uncategorized rather than
 * deleting the clips themselves. A nonexistent id is a silent no-op, not an
 * error — and so is trying to delete Uncategorized itself: it's the
 * permanent fallback bucket every cascade (including this one) lands in, so
 * it can never be removed. The UI hides its Delete button for the same
 * reason; this is the defense-in-depth backstop.
 */
export function deleteCategory(
  clips: SoundboardLibraryClip[],
  categories: SoundboardCategory[],
  id: string,
): { clips: SoundboardLibraryClip[]; categories: SoundboardCategory[] } {
  if (id === UNCATEGORIZED_CATEGORY_ID) return { clips, categories };
  return {
    clips: clips.map((c) => (c.categoryId === id ? { ...c, categoryId: UNCATEGORIZED_CATEGORY_ID } : c)),
    categories: categories.filter((c) => c.id !== id),
  };
}

/**
 * Reposition a category in the list, mirroring `moveClipToCategory`'s shape:
 * `beforeId: null` moves it to the end, otherwise it lands immediately before
 * that category. A nonexistent id (either one) is a silent no-op.
 *
 * Category order is load-bearing, not cosmetic: `activeClips` orders by
 * category first, and positional trigger bindings index into that — so with two
 * categories shared, this is what decides which block of hotkeys each occupies.
 * Uncategorized is deliberately movable here (it's only undeletable), since
 * pinning it first would stop a user putting their main category on position 1.
 */
export function reorderCategory(
  categories: SoundboardCategory[],
  id: string,
  beforeId: string | null = null,
): SoundboardCategory[] {
  if (id === beforeId) return categories;
  const moving = categories.find((c) => c.id === id);
  if (!moving) return categories;
  const rest = categories.filter((c) => c.id !== id);
  const at = beforeId === null ? rest.length : rest.findIndex((c) => c.id === beforeId);
  const index = at === -1 ? rest.length : at;
  return [...rest.slice(0, index), moving, ...rest.slice(index)];
}

/**
 * Move a clip to a category — and, since drag position IS clip order (the
 * global array's order is what every category-filtered view renders in),
 * optionally reposition it too — subject to the shared active-clip cap when
 * the destination is itself shared. A nonexistent hash is a silent no-op.
 * `beforeHash: null` means "append to the end" (of the destination category,
 * which for a global-array append is the same thing, since everything
 * already in that category keeps its relative order); a given `beforeHash`
 * inserts immediately before that clip — `beforeHash` need not belong to the
 * destination category (a caller dropping onto a specific row already knows
 * it does).
 */
export function moveClipToCategory(
  clips: SoundboardLibraryClip[],
  categories: SoundboardCategory[],
  hash: string,
  categoryId: string,
  beforeHash: string | null = null,
): { clips: SoundboardLibraryClip[] } | { error: 'too-many-active-clips' } {
  const check = canMoveClipToCategory(clips, categories, hash, categoryId);
  if (!check.ok) return { error: check.reason };
  const clip = clips.find((c) => c.hash === hash);
  if (!clip || hash === beforeHash) return { clips };
  const moved: SoundboardLibraryClip = { ...clip, categoryId };
  const rest = clips.filter((c) => c.hash !== hash);
  const insertAt = beforeHash === null ? rest.length : rest.findIndex((c) => c.hash === beforeHash);
  const at = insertAt === -1 ? rest.length : insertAt;
  return { clips: [...rest.slice(0, at), moved, ...rest.slice(at)] };
}

/** Rename a clip. Null = rejected (unknown hash, or empty/whitespace-only name). */
export function renameClip(clips: SoundboardLibraryClip[], hash: string, name: unknown): SoundboardLibraryClip[] | null {
  const clamped = clampString(name, MAX_SOUNDBOARD_CLIP_NAME_LEN);
  if (!clamped) return null;
  if (!clips.some((c) => c.hash === hash)) return null;
  return clips.map((c) => (c.hash === hash ? { ...c, name: clamped } : c));
}

/**
 * Set (or clear) a clip's tile icon. Null = rejected — an unknown hash, or an
 * icon name that isn't on the shared allowlist.
 *
 * Passing `icon: null` explicitly CLEARS it, which is how the picker's "None"
 * cell works; that has to delete the key rather than store a falsy value, so
 * the manifest keeps matching what a never-iconed clip looks like on disk and
 * on the wire.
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

/**
 * Set or clear a clip's local custom tile accent color. An invalid color
 * rejects the mutation (returns null); null or empty string clears the field so
 * the manifest entry keeps matching what an uncolored clip looks like.
 */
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
 * Toggle a category's whole-category share state. Sharing is capped
 * (delegates to @chickadee/shared's canShareCategory); unsharing always
 * succeeds, since retracting a category can only decrease both caps.
 */
export function setCategoryShared(
  clips: SoundboardLibraryClip[],
  categories: SoundboardCategory[],
  id: string,
  shared: boolean,
): { categories: SoundboardCategory[] } | { error: 'too-many-shared-categories' | 'too-many-active-clips' } {
  if (shared) {
    const check = canShareCategory(clips, categories, id);
    if (!check.ok) return { error: check.reason };
  }
  return { categories: categories.map((c) => (c.id === id ? { ...c, shared } : c)) };
}

// --- Cache directory decisions ---
//
// The cache is content-addressed and shared by two populations with very
// different lifetimes: the user's own clips (manifest-backed, capped,
// user-managed) and clips pulled from peers (no manifest entry, no UI, no
// deletion path of their own). Everything below exists to keep the second
// population bounded and visible without a second index file to keep in sync
// — a file's mtime IS its last-used timestamp, touched on every cache read.

/** One entry of a cache-directory listing, reduced to just what these decisions need. */
export interface CacheFileEntry {
  name: string;
  mtimeMs: number;
  sizeBytes: number;
}

/** The content hash a cache filename encodes, or null if it isn't a well-formed `<sha256>.mp3`. */
export function cacheFileHash(name: string): string | null {
  if (!name.endsWith(CACHE_EXT)) return null;
  return sanitizeSoundboardHash(name.slice(0, -CACHE_EXT.length));
}

/**
 * A leftover temp/partial file from an ingest or P2P receive that never
 * finished. Both the happy path and the `will-quit` handler clean up their
 * own, so anything still here at startup is crash/kill debris.
 */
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
 * Split a cache-directory listing by provenance — the single place a cache
 * filename is interpreted, shared by the startup sweep, the storage readout,
 * and the manual "clear synced" action so the three can't disagree about what
 * counts as the user's own.
 *
 * Anything unrecognizable that ISN'T our own debris is left strictly alone
 * rather than swept: a stray file a user dropped into their own userData
 * directory is not ours to delete.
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

/**
 * Evict least-recently-used synced entries until the bucket fits `maxBytes`.
 * mtime is the last-used timestamp (touched on every cache read — playback
 * decode or serving a peer), so the coldest clips go first and anything in
 * active rotation survives. Own clips are never passed in; only the caller's
 * `synced` bucket is subject to this.
 */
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
 * The one-shot startup reconciliation between the cache directory and the
 * manifest: crash debris, then synced clips past the TTL, then — if the synced
 * bucket is STILL over MAX_SYNCED_CACHE_BYTES — its coldest entries until it
 * fits. The TTL and the size cap catch different failure modes (a slow tail of
 * stale clips vs. a fast flood of fresh ones), so both passes are needed; see
 * each constant's doc comment. Own clips are exempt from both, however old or
 * large: the manifest is what marks a clip as the user's own.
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
