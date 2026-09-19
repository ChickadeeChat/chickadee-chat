import { makeBatchFileId } from '../webrtc/fileTransferPolicy';
import type { ReceiverIo } from '../webrtc/transferQueue';

type FileTransferBridge = Window['chickadee']['fileTransfer'];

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
  const ensureOpen = async (): Promise<void> => {
    if (opened) return;
    if (!(await open())) throw new Error('rejected');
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
    abort: () => (opened ? io.abort() : Promise.resolve()),
  };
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
