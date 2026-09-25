import { useCallback } from 'react';
import { MAX_BATCH_FILES, sanitizeFileOfferMeta, type NonMirrorMessage, type SpacePresence } from '@chickadee/shared';
import type { RefObject } from 'react';
import { createSendLink } from '../webrtc/fileTransferLink';
import { OFFER_TIMEOUT_MS } from '../webrtc/fileTransferPolicy';
import { throttleUpload } from '../lib/transferLimits';
import { fileCancel, type TransferCard, type TransferCardStore } from './useTransferCards';

export interface FileSendArgs {
  store: TransferCardStore;
  send: (message: NonMirrorMessage) => void;
  iceServers: RTCIceServer[];
  spacePresenceRef: RefObject<SpacePresence[]>;
}

export interface FileSend {
  /** Send file(s) to a space member; more than one file becomes a batch. */
  sendFilesTo: (userId: string, files: File[]) => void;
  /** The receiver accepted: stream every file of the offer over one link, in order. */
  startSend: (transferId: string) => void;
}

/**
 * The sending half: the offer, then one link carrying all of its files in
 * lock-step, so a batch connects once and the first failure ends the rest.
 */
export function useFileSend(args: FileSendArgs): FileSend {
  const { store, send, iceServers, spacePresenceRef } = args;
  const {
    addCard,
    patch,
    settleCard,
    scheduleTimer,
    sendCancelSignal,
    linkCallbacks,
    track,
    linksRef,
    outgoingRef,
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
      track(transferId, { cancel: fileCancel(send, presence.peer.id, transferId) });
      outgoingRef.current.set(transferId, { files, total, to: presence.peer.id });
      send({
        type: 'file-offer',
        to: presence.peer.id,
        transferId,
        name: files[0].name,
        size: total,
        ...(isBatch ? { files: files.map((f) => ({ name: f.name, size: f.size })) } : {}),
      });
      scheduleTimer(transferId, OFFER_TIMEOUT_MS, () => {
        sendCancelSignal(transferId, 'timed out');
        settleCard(transferId, 'error', { error: 'No response' });
      });
    },
    [send, scheduleTimer, sendCancelSignal, settleCard, track],
  );

  const startSend = useCallback(
    (transferId: string) => {
      const outgoing = outgoingRef.current.get(transferId);
      if (!outgoing) return;
      const { files, total, to } = outgoing;
      const cb = linkCallbacks(transferId, total);
      linksRef.current.set(
        transferId,
        createSendLink({
          transferId,
          payloads: files.map((file) => async () => file),
          iceServers,
          throttle: throttleUpload,
          sendSignal: (payload) => send({ type: 'file-signal', to, transferId, ...payload }),
          cb: {
            ...cb,
            onPayload: (index) => {
              const next = files[index + 1];
              if (next) patch(transferId, { fileIndex: index + 1, fileName: next.name });
            },
          },
        }),
      );
      patch(transferId, { status: 'connecting' });
    },
    [iceServers, send, linkCallbacks, patch],
  );

  return { sendFilesTo, startSend };
}
