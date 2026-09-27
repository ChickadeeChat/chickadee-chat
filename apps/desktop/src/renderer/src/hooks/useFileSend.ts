import { useCallback, useRef } from 'react';
import {
  MAX_BATCH_FILES,
  sanitizeFileOfferMeta,
  type NonMirrorMessage,
  type PeerId,
  type ServerMessage,
} from '@chickadee/shared';
import { readPresence } from '../lib/presence';
import { OFFER_TIMEOUT_MS } from '../webrtc/fileTransferPolicy';
import type { Pull, ServeDecision } from '../webrtc/pull';
import { throttleUpload } from '../lib/transferLimits';
import type { TransferCard, TransferCardStore } from './useTransferCards';

type FetchRequest = Extract<ServerMessage, { type: 'file-fetch-request' }>;

/** The pull an accepted push rides; each serve carries its offer's id. */
export type PushPull = Pull<'file', string>;

export interface FileSendArgs {
  store: TransferCardStore;
  send: (message: NonMirrorMessage) => void;
  pull: PushPull;
}

export interface FileSend {
  /** Send file(s) to a space member; more than one file becomes a batch. */
  sendFilesTo: (userId: string, files: File[]) => void;
  /** The pull's answer to a request: an offer is served to its own recipient, once. */
  decide: (msg: FetchRequest) => ServeDecision<string>;
  /** The recipient's `file-cancel` for an offer it has not pulled: a decline. */
  handleDecline: (transferId: string, from: PeerId) => void;
}

/** An offer's files, held until its recipient pulls them (a single file is a batch of one). */
interface HeldOffer {
  files: File[];
  total: number;
  to: PeerId;
}

/**
 * The sending half: the offer, then a serve of all of its files over one link
 * in lock-step, so a batch connects once and the first failure ends the rest.
 */
export function useFileSend(args: FileSendArgs): FileSend {
  const { store, send, pull } = args;
  const { addCard, patch, settleCard, scheduleTimer, clearTimer, track, handleProgress } = store;
  const offersRef = useRef(new Map<string, HeldOffer>());

  const sendFilesTo = useCallback(
    (userId: string, files: File[]) => {
      if (files.length === 0) return;
      const transferId = crypto.randomUUID();
      const presence = readPresence().spacePresence.find(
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
      const to = presence.peer.id;
      offersRef.current.set(transferId, { files, total, to });
      track(transferId, {
        settled: () => {
          // Never pulled: the receiver's prompt goes with it.
          if (offersRef.current.delete(transferId)) send({ type: 'file-cancel', to, transferId });
          pull.withdraw(({ meta }) => (meta === transferId ? 'cancelled' : null));
        },
      });
      send({
        type: 'file-offer',
        to,
        transferId,
        name: files[0].name,
        size: total,
        ...(isBatch ? { files: files.map((f) => ({ name: f.name, size: f.size })) } : {}),
      });
      scheduleTimer(transferId, OFFER_TIMEOUT_MS, () => settleCard(transferId, 'error', { error: 'No response' }));
    },
    [send, pull, addCard, settleCard, scheduleTimer, track],
  );

  const decide = useCallback(
    (msg: FetchRequest): ServeDecision<string> => {
      const { transferId } = msg;
      const offer = offersRef.current.get(transferId);
      if (offer?.to !== msg.from) return { decline: 'unavailable' };
      offersRef.current.delete(transferId);
      clearTimer(transferId); // the offer timeout
      patch(transferId, { status: 'connecting' });
      const { files, total } = offer;
      return {
        meta: transferId,
        start: () => ({
          payloads: files.map((file) => async () => file),
          throttle: throttleUpload,
          on: {
            progress: (bytes) => handleProgress(transferId, total, bytes),
            payload: (index) => {
              const next = files[index + 1];
              if (next) patch(transferId, { fileIndex: index + 1, fileName: next.name });
            },
            done: () => settleCard(transferId, 'done', { bytesDone: total }),
            end: (failure) =>
              failure.kind === 'error'
                ? settleCard(transferId, 'error', { error: failure.reason })
                : settleCard(transferId, 'cancelled'),
          },
        }),
      };
    },
    [clearTimer, patch, handleProgress, settleCard],
  );

  const handleDecline = useCallback(
    (transferId: string, from: PeerId) => {
      if (offersRef.current.get(transferId)?.to !== from) return;
      offersRef.current.delete(transferId);
      settleCard(transferId, 'declined');
    },
    [settleCard],
  );

  return { sendFilesTo, decide, handleDecline };
}
