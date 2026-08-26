// Crash-safe file replacement, shared by every JSON store main persists.
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Write a sibling temp file, flush it, then rename it over the target.
 *
 * A plain `writeFileSync` truncates the target first, so a crash mid-write
 * leaves a half-written file — and every JSON store here treats an unparseable
 * file as "start over", so a torn write discards ALL of the user's state, not
 * just the change in flight. `rename()` is atomic on NTFS and POSIX alike.
 *
 * The `fsync` is best-effort (some network/FUSE mounts reject it). The directory
 * entry is deliberately NOT synced: unavailable on Windows, and not worth a
 * POSIX-only branch for preference data.
 *
 * Throws on failure with the previous file intact, so callers keep their own
 * error handling.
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
