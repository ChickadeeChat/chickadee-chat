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
 * One file of a batch whose folder main authorized under `batchId`. The stream
 * opens on the first write (or at finish, for a zero-byte file), so a batch
 * holds only the one `.part` its link is writing.
 */
export function batchFileIo(
  bridge: FileTransferBridge,
  batchId: string,
  index: number,
  name: string,
  relDir?: string,
): ReceiverIo {
  // Main's key for this file's save stream; it never travels on the wire.
  const fileId = makeBatchFileId(batchId, index);
  let opened = false;
  const ensureStream = async (): Promise<void> => {
    if (opened) return;
    if ((await bridge.beginBatchFileSave(batchId, fileId, name, relDir)) == null) throw new Error('save rejected');
    opened = true;
  };
  return {
    write: async (chunk) => {
      await ensureStream();
      return bridge.writeChunk(fileId, chunk);
    },
    finish: async () => {
      await ensureStream();
      await bridge.endSave(fileId);
    },
    abort: () => (opened ? bridge.abortSave(fileId) : Promise.resolve()),
  };
}
