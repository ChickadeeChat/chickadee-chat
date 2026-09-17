import { sanitizeSaveFileName, sanitizeSharedFolderPath, suffixedFileName } from '@chickadee/shared';

/**
 * Explorer-style free name for a save ("clip.mp4" -> "clip (2).mp4" -> ...).
 *
 * Takes the taken-check as a predicate rather than touching the filesystem, so
 * the loop is unit-testable without a real directory — the same wiring/logic
 * split as windowSize.ts and hotkeyLogic.ts. The caller supplies whatever
 * "taken" means for it, which in main is: the file exists, its `.part` exists,
 * or another active save has already claimed that final path.
 */
export function availableFileName(
  suggestedName: string,
  isTaken: (candidate: string) => boolean,
  now: () => number = Date.now,
): string {
  const base = sanitizeSaveFileName(suggestedName);
  let candidate = base;
  for (let n = 2; isTaken(candidate); n++) {
    // A pathological directory could exhaust suffixes; a timestamp always frees us.
    if (n > 999) return `${now()}-${base}`;
    candidate = suffixedFileName(base, n);
  }
  return candidate;
}

/** A folder's free name: "Mods" -> "Mods (2)", never split at a dot the way a file's is. */
export function availableDirName(name: string, isTaken: (candidate: string) => boolean, now: () => number = Date.now): string {
  const base = sanitizeSaveFileName(name);
  let candidate = base;
  for (let n = 2; isTaken(candidate); n++) {
    if (n > 999) return `${now()}-${base}`;
    candidate = `${base} (${n})`;
  }
  return candidate;
}

/**
 * A pulled file's folder under its batch folder, as safe segments. The first
 * segment is allocated free ONCE per batch and remembered in `tops`, so a
 * second download of "Mods" lands in "Mods (2)" while every file of one
 * download, a retry's included, stays together. null = not a catalog folder.
 */
export function resolveRelDir(
  relDir: string,
  tops: Map<string, string>,
  isTaken: (name: string) => boolean,
): string[] | null {
  if (!relDir) return [];
  if (!sanitizeSharedFolderPath(relDir)) return null;
  const requested = relDir.split('/');
  // Keyed by the requested name: two that sanitize alike (".git", "git") must not merge.
  let top = tops.get(requested[0]);
  if (top === undefined) {
    const allocated = new Set(tops.values());
    top = availableDirName(requested[0], (candidate) => isTaken(candidate) || allocated.has(candidate));
    tops.set(requested[0], top);
  }
  return [top, ...requested.slice(1).map((segment) => sanitizeSaveFileName(segment))];
}
