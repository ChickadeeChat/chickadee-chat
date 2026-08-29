import { sanitizeSaveFileName, suffixedFileName } from '@chickadee/shared';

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
