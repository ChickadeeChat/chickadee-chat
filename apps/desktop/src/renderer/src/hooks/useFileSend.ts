import { useCallback } from 'react';
import { MAX_BATCH_FILES, sanitizeFileOfferMeta, type ClientMessage, type SpacePresence } from '@chickadee/shared';
import type { RefObject } from 'react';
import { createSendLink } from '../webrtc/fileTransferLink';
import { OFFER_TIMEOUT_MS, makeBatchFileId } from '../webrtc/fileTransferPolicy';
import type { TransferCard, TransferCardStore } from './useTransferCards';

export interface FileSendArgs {
  store: TransferCardStore;
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
  spacePresenceRef: RefObject<SpacePresence[]>;
}

export interface FileSend {
  /** Send file(s) to a space member; more than one file becomes a batch. */
  sendFilesTo: (userId: string, files: File[]) => void;
  /** Start the send batch's next file over a fresh derived-id link (sequential). */
  startNextBatchFile: (batchId: string) => void;
}

/**
 * The sending half: the offer, and the sequential run of a batch's files. One
 * dedicated link per file, first failure aborting the rest.
 */
export function useFileSend(args: FileSendArgs): FileSend {
  const { store, send, iceServers, spacePresenceRef } = args;
  const {
    addCard,
    patch,
    settleCard,
    scheduleTimer,
    sendCancelSignal,
    handleProgress,
    linksRef,
    filesRef,
    sendBatchesRef,
    peerSessionRef,
  } = store;

  const sendFilesTo = useCallback(
    (userId: string, files: File[]) => {
      if (files.length === 0) return;
      const transferId = crypto.randomUUID();
      const presence = spacePresenceRef.current.find(
        (p) => p.peer.userId === userId && p.leftAt === undefined,
      );
      const isBatch = files.length > 1;
      const total = files.reduce((sum, f) => sum + f.size, 0);
      const card: TransferCard = {
        id: transferId,
        direction: 'send',
        peerName: presence?.peer.displayName ?? 'Unknown user',
        fileName: files[0].name || 'file',
        size: total,
        bytesDone: 0,
        rateBps: 0,
        status: 'awaiting-accept',
        ...(isBatch ? { fileIndex: 0, fileCount: files.length } : {}),
      };
      addCard(card);
      if (!presence) {
        settleCard(transferId, 'error', { error: 'User is offline' });
        return;
      }
      if (files.length > MAX_BATCH_FILES || files.some((f) => !sanitizeFileOfferMeta(f.name, f.size))) {
        settleCard(transferId, 'error', {
          error: isBatch ? `Cannot send these files (max ${MAX_BATCH_FILES})` : 'Cannot send this file',
        });
        return;
      }
      peerSessionRef.current.set(transferId, presence.peer.id);
      if (isBatch) {
        sendBatchesRef.current.set(transferId, {
          files,
          to: presence.peer.id,
          index: 0,
          doneBytes: 0,
          total,
        });
        send({
          type: 'file-offer',
          to: presence.peer.id,
          transferId,
          name: files[0].name,
          size: total,
          files: files.map((f) => ({ name: f.name, size: f.size })),
        });
      } else {
        filesRef.current.set(transferId, files[0]);
        send({ type: 'file-offer', to: presence.peer.id, transferId, name: files[0].name, size: files[0].size });
      }
      scheduleTimer(transferId, OFFER_TIMEOUT_MS, () => {
        sendCancelSignal(transferId, 'timed out');
        settleCard(transferId, 'error', { error: 'No response' });
      });
    },
    [send, scheduleTimer, sendCancelSignal, settleCard],
  );

  /** Wire a single-file link's callbacks into card state (v1 path, unchanged). */
  /** Start the send batch's next file over a fresh derived-id link (sequential). */
  const startNextBatchFile = useCallback(
    function startNext(batchId: string): void {
      const batch = sendBatchesRef.current.get(batchId);
      if (!batch) return;
      const file = batch.files[batch.index];
      if (!file) return;
      const fileId = makeBatchFileId(batchId, batch.index);
      const link = createSendLink({
        transferId: fileId,
        payloads: [async () => file],
        iceServers,
        sendSignal: (payload) =>
          send({ type: 'file-signal', to: batch.to, transferId: fileId, ...payload }),
        cb: {
          onProgress: (bytes) => {
            const b = sendBatchesRef.current.get(batchId);
            if (!b) return;
            handleProgress(batchId, b.total, b.doneBytes + bytes, {
              fileIndex: b.index,
              fileName: file.name,
            });
          },
          onDone: () => {
            const b = sendBatchesRef.current.get(batchId);
            if (!b) return;
            linksRef.current.get(fileId)?.close();
            linksRef.current.delete(fileId);
            b.doneBytes += file.size;
            b.index += 1;
            if (b.index >= b.files.length) {
              settleCard(batchId, 'done', { bytesDone: b.doneBytes });
            } else {
              patch(batchId, { bytesDone: b.doneBytes, fileIndex: b.index, fileName: b.files[b.index].name });
              startNext(batchId);
            }
          },
          onError: (reason) => {
            sendCancelSignal(batchId, reason);
            settleCard(batchId, 'error', { error: reason });
          },
          onPeerCancel: () => settleCard(batchId, 'cancelled'),
        },
      });
      linksRef.current.set(fileId, link);
    },
    [iceServers, send, handleProgress, settleCard, patch, sendCancelSignal],
  );

  return { sendFilesTo, startNextBatchFile };
}
