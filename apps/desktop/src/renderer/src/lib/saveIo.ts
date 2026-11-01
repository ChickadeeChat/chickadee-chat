import { makeBatchFileId } from '../webrtc/fileTransferPolicy';
import type { ReceiverIo } from '../webrtc/transferQueue';

type FileTransferBridge = Window['chickadee']['fileTransfer'];
type CacheBridge = Window['chickadee']['soundboard']['cache'] | Window['chickadee']['chatImages']['cache'];

/** Gives back a claimed destination: one file's open save (its `.part` goes too), or a batch's folder. */
export function releaseDestination(bridge: FileTransferBridge, id: string, single: boolean): void {
  void (single ? bridge.abortSave(id) : bridge.releaseBatch(id)).catch(() => undefined);
}

/**
 * Claims from main where a receive of `bytes` lands under `id`: one file's
 * save, or a batch's folder, behind a dialog when `ask`. `refused` covers a
 * closed dialog; a claim short of room is given back before it answers `full`.
 */
export async function claimDestination(
  bridge: FileTransferBridge,
  id: string,
  { single, ask, name, bytes }: { single: boolean; ask: boolean; name: string; bytes: number },
): Promise<'ok' | 'refused' | 'full'> {
  let granted: string | null = null;
  try {
    if (single) granted = await (ask ? bridge.beginSave(id, name) : bridge.beginAutoSave(id, name));
    else granted = await (ask ? bridge.beginBatchSave(id) : bridge.authorizeAutoBatch(id));
  } catch {
    // A failed claim is a refused one.
  }
  if (granted == null) return 'refused';
  const free = await bridge.freeSpace(id).catch(() => null);
  if (free === null || free >= bytes) return 'ok';
  releaseDestination(bridge, id, single);
  return 'full';
}

/** Writes into a save main already opened under `id` (Save As, or a dialog-less save). */
export function openSaveIo(bridge: FileTransferBridge, id: string): ReceiverIo {
  return {
    write: (chunk) => bridge.writeChunk(id, chunk),
    finish: async () => {
      await bridge.endSave(id);
    },
    abort: () => bridge.abortSave(id),
  };
}

/**
 * Opens its stream on the first write, or at finish for a zero-byte payload. A
 * link holds only the one stream it is writing, and a payload that never
 * arrives opens nothing, so there is nothing to abort for it either.
 */
export function lazyIo(open: () => Promise<boolean>, io: ReceiverIo): ReceiverIo {
  let opened = false;
  let aborted = false;
  const ensureOpen = async (): Promise<void> => {
    if (opened) return;
    if (!(await open())) throw new Error('rejected');
    // An abort that landed mid-open found nothing to close, so main still holds the key.
    if (aborted) {
      await io.abort();
      throw new Error('aborted');
    }
    opened = true;
  };
  return {
    write: async (chunk) => {
      await ensureOpen();
      return io.write(chunk);
    },
    finish: async () => {
      await ensureOpen();
      await io.finish();
    },
    abort: () => {
      aborted = true;
      return opened ? io.abort() : Promise.resolve();
    },
  };
}

/** One hash written into a content cache; `begin` opens its `.part` on the first write. */
export function cacheWriteIo(cache: CacheBridge, hash: string, begin: () => Promise<boolean>): ReceiverIo {
  return lazyIo(begin, {
    write: (chunk) => cache.writeChunk(hash, chunk),
    finish: () => cache.endWrite(hash),
    abort: () => cache.abortWrite(hash),
  });
}

/** One file of a batch whose folder main authorized under `batchId`. */
export function batchFileIo(
  bridge: FileTransferBridge,
  batchId: string,
  index: number,
  name: string,
  relDir?: string,
): ReceiverIo {
  // Main's key for this file's save stream; it never travels on the wire.
  const fileId = makeBatchFileId(batchId, index);
  return lazyIo(
    async () => (await bridge.beginBatchFileSave(batchId, fileId, name, relDir)) != null,
    openSaveIo(bridge, fileId),
  );
}
