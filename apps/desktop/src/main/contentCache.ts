import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { access, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { sanitizeContentHash } from '@chickadee/shared';
import {
  cacheFileHash,
  partitionCache,
  planCacheSweep,
  planEviction,
  type CacheFileEntry,
  type CachePolicy,
} from './contentCacheLogic';
import { createPartSink } from './partSink';
import { sha256Hex } from './soundboardHash';

/**
 * A content-addressed cache of `<sha256><ext>` files under userData, shared by
 * our own ingest and bytes pulled from peers. The renderer only ever names a
 * hash; every method taking one from it validates it here. Retention (see
 * contentCacheLogic) is a startup sweep plus a byte budget re-checked after
 * each accepted file.
 */

// Bounded so a renderer bug can't open an unbounded number of file handles in
// one tick: the same anti-nonsense habit as MAX_SOUNDBOARD_FETCH_HASHES.
const MAX_PROBE_BATCH = 256;

export interface CacheStats {
  keptBytes: number;
  evictableBytes: number;
  evictableCount: number;
}

const sum = (entries: readonly CacheFileEntry[]): number => entries.reduce((total, e) => total + e.sizeBytes, 0);

/** `keep` names hashes never evicted, or `'all'`, read at each use. */
export function createContentCache(
  dirName: string,
  exts: readonly string[],
  policy: CachePolicy,
  keep: () => ReadonlySet<string> | 'all' = () => new Set(),
) {
  const dir = (): string => join(app.getPath('userData'), dirName);

  /** For a hash main computed or already validated. */
  const path = (hash: string, ext = exts[0]): string => join(dir(), `${hash}${ext}`);

  /** Named so the startup sweep takes a leftover for debris. */
  const tempPath = (ext = ''): string => join(dir(), `.tmp-${randomUUID()}${ext}`);

  /** The one place a hash from outside becomes a path: null unless it is a sha256 in one of this cache's extensions. */
  const validPath = (hash: unknown, ext: unknown = exts[0]): string | null => {
    const h = sanitizeContentHash(hash);
    return h !== null && exts.includes(ext as string) ? path(h, ext as string) : null;
  };

  async function scan(): Promise<CacheFileEntry[]> {
    let names: string[];
    try {
      names = await readdir(dir());
    } catch {
      return [];
    }
    const entries: CacheFileEntry[] = [];
    await Promise.all(
      names.map(async (name) => {
        try {
          const info = await stat(join(dir(), name));
          if (info.isFile()) entries.push({ name, sizeBytes: info.size, mtimeMs: info.mtimeMs });
        } catch {
          /* vanished mid-scan */
        }
      }),
    );
    return entries;
  }

  const unlinking = new Map<string, Promise<void>>();

  // Re-reads keep() now: a plan made before an await may name a file a caller has since listed.
  async function unlinkAll(names: readonly string[]): Promise<void> {
    const kept = keep();
    await Promise.all(
      names.map((name) => {
        const hash = cacheFileHash(name, exts);
        if (hash !== null && (kept === 'all' || kept.has(hash))) return;
        // After any earlier unlink of the same name, so the entry an add waits on settles last.
        const done: Promise<void> = (unlinking.get(name) ?? Promise.resolve())
          .then(() => unlink(join(dir(), name)))
          .catch(() => {})
          .finally(() => {
            if (unlinking.get(name) === done) unlinking.delete(name);
          });
        unlinking.set(name, done);
        return done;
      }),
    );
  }

  const partition = async () => partitionCache(await scan(), exts, keep());

  // The startup sweep alone would let a peer flooding fresh files grow the
  // cache until the app restarts. Runs 2 s after the first file of a burst, which
  // later arrivals must not push back, and single-flight, since a scan per file
  // would be wasteful; errors are swallowed so a locked file never surfaces as a
  // failed transfer.
  let budgetTimer: ReturnType<typeof setTimeout> | null = null;
  let budgetRunning = false;

  function scheduleBudget(): void {
    if (budgetTimer) return;
    budgetTimer = setTimeout(async () => {
      budgetTimer = null;
      if (budgetRunning) return;
      budgetRunning = true;
      try {
        await unlinkAll(planEviction((await partition()).evictable, policy.maxBytes).map((e) => e.name));
      } catch {
        /* best effort */
      } finally {
        budgetRunning = false;
      }
    }, 2_000);
  }

  /** Renames the temp onto its hash, or drops it when that file exists. Resolves with whether the file is new. */
  async function land(temp: string, hash: string, ext: string): Promise<boolean> {
    const finalPath = path(hash, ext);
    // A deletion still in flight would take the file this add is about to report.
    for (let pending; (pending = unlinking.get(`${hash}${ext}`)); ) await pending;
    const created = !existsSync(finalPath);
    if (created) {
      await rename(temp, finalPath);
      scheduleBudget();
    } else void unlink(temp).catch(() => {});
    return created;
  }

  // Integrity check: the filename IS the claimed hash, and that name is what
  // every reader trusts, so a corrupted or spoofed transfer must never be
  // accepted under a false name.
  const writes = createPartSink(async (hash, partPath, finalPath) => {
    if ((await sha256Hex(await readFile(partPath))) !== hash) throw new Error('content hash mismatch');
    await rename(partPath, finalPath);
  });

  return {
    path,

    /** A `<sha256><ext>` basename (the tail of a chickadee-img:// URL) as a path, or null: the path-traversal guard. */
    resolve: (name: string): string | null => (cacheFileHash(name, exts) === null ? null : join(dir(), name)),

    /**
     * Index-aligned with the input, the contract every caller relies on: every
     * call site is a batch. `access` rather than `existsSync` because a
     * synchronous stat blocks the main process and everything queued on it.
     */
    async hasMany(items: unknown, ref: (item: unknown) => [hash: unknown, ext?: unknown] = (item) => [item]): Promise<boolean[]> {
      if (!Array.isArray(items)) return [];
      return Promise.all(
        items.slice(0, MAX_PROBE_BATCH).map(async (item) => {
          const file = validPath(...ref(item));
          if (!file) return false;
          try {
            await access(file);
            return true;
          } catch {
            return false;
          }
        }),
      );
    },

    async read(hash: unknown, ext?: unknown): Promise<Uint8Array | null> {
      const file = validPath(hash, ext);
      if (!file) return null;
      try {
        const bytes = await readFile(file);
        // Touch: mtime IS the last-used time retention goes by, so every real use
        // (showing or playing it, or serving it to a peer) keeps a file alive.
        // Un-awaited and best-effort: a locked file must never delay or fail the
        // read it is for.
        const now = new Date();
        void utimes(file, now, now).catch(() => {});
        return bytes;
      } catch {
        return null;
      }
    },

    /**
     * Our own bytes. Hashing HERE rather than in the renderer keeps ONE SHA-256
     * implementation, at the point bytes hit disk: letting the renderer name the
     * file it writes would reopen the spoofing surface a receive verifies
     * against. Resolves with the hash, or null if the write failed.
     */
    async put(bytes: Uint8Array, ext: string): Promise<string | null> {
      const hash = await sha256Hex(bytes);
      // Content-addressed: identical bytes are already the same file.
      if (existsSync(path(hash, ext)) && !unlinking.has(`${hash}${ext}`)) return hash;
      const temp = tempPath();
      try {
        await writeFile(temp, bytes);
        await land(temp, hash, ext);
      } catch {
        await unlink(temp).catch(() => {});
        return null;
      }
      return hash;
    },

    /**
     * A file `write` produces at the temp path, added under its hash. Callers must
     * list the returned hash before their next await: until then a file that
     * already existed is evictable by Clear or the byte cap.
     */
    async putFile<T>(
      ext: string,
      write: (temp: string) => Promise<T>,
    ): Promise<{ hash: string; created: boolean; sizeBytes: number; value: T }> {
      const temp = tempPath(ext);
      try {
        const value = await write(temp);
        const bytes = await readFile(temp);
        const hash = await sha256Hex(bytes);
        return { hash, created: await land(temp, hash, ext), sizeBytes: bytes.length, value };
      } catch (err) {
        await unlink(temp).catch(() => {});
        throw err;
      }
    },

    beginWrite(hash: unknown, ext?: unknown): boolean {
      const file = validPath(hash, ext);
      return file !== null && !existsSync(file) && writes.open(hash as string, file);
    },

    writeChunk: writes.write,

    /** Resolves with the accepted hash, so the caller can tell the renderer. */
    async endWrite(hash: unknown): Promise<string> {
      await writes.end(hash);
      scheduleBudget();
      return hash as string;
    },

    abortWrite: writes.abort,

    abortWrites: writes.abortAll,

    /** Creates the folder and sweeps it. Resolves with the kept hashes whose file is gone, so the owner can repair its records. */
    async init(): Promise<string[]> {
      mkdirSync(dir(), { recursive: true });
      // BEFORE the scan, not after: a file added while the scan is in flight has
      // no entry yet, so planning against a newer keep set would report it
      // missing and delete its record out from under a successful add.
      // The deletions re-read keep, so a file listed mid-scan survives them.
      const kept = keep();
      const plan = planCacheSweep(await scan(), exts, kept, Date.now(), policy);
      await unlinkAll(plan.unlink);
      return plan.missingKept;
    },

    async stats(): Promise<CacheStats> {
      const { kept, evictable } = await partition();
      return { keptBytes: sum(kept), evictableBytes: sum(evictable), evictableCount: evictable.length };
    },

    /** Deletes every evictable file. Kept files stay, and so does debris: a receive may be in flight. */
    async clear(): Promise<void> {
      await unlinkAll((await partition()).evictable.map((e) => e.name));
    },

    /** Deletes the named hashes' files; one already gone is fine. */
    async discard(hashes: readonly string[]): Promise<void> {
      await unlinkAll(hashes.map((hash) => `${hash}${exts[0]}`));
    },

    /** For will-quit: drops the budget timer, open writes and their `.part` files. */
    destroy(): void {
      if (budgetTimer) clearTimeout(budgetTimer);
      budgetTimer = null;
      writes.destroy();
    },
  };
}
