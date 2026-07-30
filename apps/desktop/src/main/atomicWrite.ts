// Crash-safe file replacement, shared by every JSON store main persists.
// No Electron imports, so it's unit-testable — same split as windowSize.ts /
// hotkeyLogic.ts.
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Replace a file's contents atomically: write a sibling temp file, flush it,
 * then rename it over the target.
 *
 * A plain `writeFileSync` truncates the target before writing, so a crash,
 * force-kill, or power loss mid-write leaves a half-written file — and every
 * JSON store here treats an unparseable file as "start over" (settings fall
 * back to `defaultSettings()`, the soundboard manifest resets to empty). A torn
 * write therefore discards ALL of the user's state, not just the change in
 * flight. `rename()` is atomic on NTFS and POSIX alike, so a reader only ever
 * sees the complete old file or the complete new one.
 *
 * The `fsync` makes the new bytes durable before the rename publishes them, and
 * is best-effort: some filesystems (network shares, a few FUSE mounts) reject
 * it, and skipping it is still strictly better than a truncating write. The
 * directory entry itself is deliberately not synced — that isn't available on
 * Windows and isn't worth a POSIX-only branch for preference data.
 *
 * Throws on failure (leaving the previous file intact), so callers keep their
 * existing error handling.
 */
export function atomicWriteFileSync(path: string, data: string): void {
  const tmp = `${path}.tmp`;
  try {
    const fd = openSync(tmp, 'w');
    try {
      writeFileSync(fd, data);
      try {
        fsyncSync(fd);
      } catch {
        // Best-effort — see above.
      }
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (err) {
    // Clear the partial temp so it can't be mistaken for real data later; the
    // target still holds the last complete write.
    try {
      rmSync(tmp, { force: true });
    } catch {
      // Cleanup is best-effort too.
    }
    throw err;
  }
}
