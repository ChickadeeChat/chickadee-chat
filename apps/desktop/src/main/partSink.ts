import { createWriteStream, unlinkSync, type WriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';

/**
 * Keyed write streams for bytes arriving over IPC. Data lands in
 * `<final>.part` and only `land` (verify, rename, mark) makes the final name
 * appear, so a torn write never looks finished. A key stays held until its end
 * settles, so a second write of it cannot touch a `.part` still being verified
 * or renamed.
 */

interface PartWrite {
  stream: WriteStream;
  partPath: string;
  finalPath: string;
  /** First stream error (e.g. disk full); later writes fail fast on it. */
  failed: Error | null;
  /** Its end owns the key and the cleanup; an abort must not free the key mid-landing. */
  ending: boolean;
}

export interface PartSink {
  /** False when the key or the final path is already held. */
  open: (key: string, finalPath: string) => boolean;
  /** The final path an open write lands at. */
  pathOf: (key: unknown) => string | undefined;
  holds: (finalPath: string) => boolean;
  write: (key: unknown, chunk: unknown) => Promise<void>;
  /** Resolves with the final path. On any failure the `.part` is gone and the key free. */
  end: (key: unknown) => Promise<string>;
  abort: (key: unknown) => Promise<void>;
  /** Every open write, for a renderer that reloaded: nothing is left to end them. */
  abortAll: () => Promise<void>;
  /** For will-quit, so synchronous. */
  destroy: () => void;
}

export function createPartSink(land: (key: string, partPath: string, finalPath: string) => Promise<void>): PartSink {
  const writes = new Map<unknown, PartWrite>();

  // Waits for the fd to actually close: Windows holds the file until then.
  const destroyed = (stream: WriteStream): Promise<void> =>
    new Promise((resolve) => {
      if (stream.closed) return resolve();
      stream.once('close', () => resolve());
      stream.destroy();
    });

  const holds = (finalPath: string): boolean => [...writes.values()].some((entry) => entry.finalPath === finalPath);

  // Frees the key at once, so a retry right behind the abort can reopen it.
  const abort = async (key: unknown): Promise<void> => {
    const entry = writes.get(key);
    if (!entry || entry.ending) return;
    writes.delete(key);
    await destroyed(entry.stream);
    await unlink(entry.partPath).catch(() => {});
  };

  return {
    open(key, finalPath) {
      if (writes.has(key) || holds(finalPath)) return false;
      const partPath = `${finalPath}.part`;
      const entry: PartWrite = { stream: createWriteStream(partPath), partPath, finalPath, failed: null, ending: false };
      entry.stream.on('error', (err) => {
        entry.failed = err;
      });
      writes.set(key, entry);
      return true;
    },

    pathOf: (key) => writes.get(key)?.finalPath,

    holds,

    async write(key, chunk) {
      const entry = writes.get(key);
      if (!entry) throw new Error('unknown write');
      if (entry.failed) throw entry.failed;
      if (!(chunk instanceof Uint8Array)) throw new Error('invalid chunk');
      // The invoke resolving per chunk IS the renderer's backpressure, and a
      // disk error (e.g. disk full) rejects the exact failing chunk.
      await new Promise<void>((resolve, reject) => {
        entry.stream.write(chunk, (err) => (err ? reject(err) : resolve()));
      });
    },

    async end(key) {
      const entry = writes.get(key);
      if (!entry) throw new Error('unknown write');
      entry.ending = true;
      try {
        if (entry.failed) throw entry.failed;
        await new Promise<void>((resolve, reject) => {
          entry.stream.once('error', reject);
          entry.stream.end(() => resolve());
        });
        await land(key as string, entry.partPath, entry.finalPath);
        return entry.finalPath;
      } catch (err) {
        await destroyed(entry.stream);
        await unlink(entry.partPath).catch(() => {});
        throw err;
      } finally {
        if (writes.get(key) === entry) writes.delete(key);
      }
    },

    abort,

    async abortAll() {
      await Promise.all([...writes.keys()].map(abort));
    },

    destroy() {
      for (const entry of writes.values()) {
        entry.stream.destroy();
        try {
          unlinkSync(entry.partPath);
        } catch {
          // The fd may still be closing on a hard quit; a stray .part never masquerades as the file.
        }
      }
      writes.clear();
    },
  };
}
