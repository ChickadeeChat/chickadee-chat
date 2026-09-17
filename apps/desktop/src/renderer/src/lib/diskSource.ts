import type { PayloadSource } from '../webrtc/fileTransferLink';

const READ_BLOCK = 1024 * 1024;

/**
 * A shared-folder file, read through main in 1 MiB blocks and sliced here into
 * the link's 64 KiB chunks: about 2,000 IPC round trips per 2 GB instead of
 * 32,000. Null when main will not open it (unlisted, changed, or gone).
 */
export async function openDiskSource(path: string, size: number): Promise<PayloadSource | null> {
  const bridge = window.chickadee?.sharedFolder;
  const handle = await bridge?.open(path, size);
  if (!bridge || !handle) return null;
  let blockStart = 0;
  let block: Uint8Array = new Uint8Array(0);
  return {
    size,
    async read(start, end) {
      if (start < blockStart || end > blockStart + block.byteLength) {
        blockStart = start;
        block = await bridge.read(handle, start, Math.min(READ_BLOCK, size - start));
      }
      // A short block (the file shrank) yields a short chunk, which the link reports as changed.
      return block.slice(start - blockStart, end - blockStart).buffer as ArrayBuffer;
    },
    close: () => void bridge.close(handle).catch(() => undefined),
  };
}
