import { useCallback, useRef } from 'react';
import {
  MAX_BATCH_FILES,
  sanitizeFileOfferMeta,
  type FileOffer,
  type NonMirrorMessage,
  type PeerId,
  type ServerMessage,
} from '@chickadee/shared';
import { readPresence } from '../lib/presence';
import { sealOffer } from '../lib/spaceCipher';
import { OFFER_TIMEOUT_MS } from '../webrtc/fileTransferPolicy';
import type { Pull, ServeDecision } from '../webrtc/pull';
import { throttleUpload } from '../lib/transferLimits';
import type { TransferCardHandle, TransferCardStore } from './useTransferCards';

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
  card: TransferCardHandle;
}

/**
 * The sending half: the offer, then a serve of all of its files over one link
 * in lock-step, so a batch connects once and the first failure ends the rest.
 */
export function useFileSend(args: FileSendArgs): FileSend {
  const { store, send, pull } = args;
  const { open } = store;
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
      const to = presence?.peer.id;
      const card = open(
        {
          id: transferId,
          direction: 'send',
          peerName: presence?.peer.displayName ?? 'Unknown user',
          fileName: files[0].name || 'file',
          size: total,
          bytesDone: 0,
          rateBps: 0,
          status: 'awaiting-accept',
          ...(isBatch ? { fileIndex: 0, fileCount: files.length } : {}),
        },
        {
          settled: () => {
            // Never pulled: the receiver's prompt goes with it.
            if (to && offersRef.current.delete(transferId)) send({ type: 'file-cancel', to, transferId });
            pull.withdraw(({ meta }) => (meta === transferId ? 'cancelled' : null));
          },
        },
      );
      if (!to) {
        card.settle('error', { error: 'User is offline' });
        return;
      }
      // Clamped as the receiver will read them, which also keeps a sealed batch inside its box bound.
      const metas = files.map((f) => sanitizeFileOfferMeta(f.name, f.size));
      if (files.length > MAX_BATCH_FILES || metas.some((m) => !m)) {
        card.settle('error', {
          error: isBatch ? `Cannot send these files (max ${MAX_BATCH_FILES})` : 'Cannot send this file',
        });
        return;
      }
      offersRef.current.set(transferId, { files, total, to, card });
      const offer = { name: metas[0]!.name, size: total, ...(isBatch ? { files: metas as FileOffer['files'] } : {}) };
      sealOffer(userId, transferId, offer, (sealed) => {
        // Taken back while it sealed: its cancel has already gone.
        if (offersRef.current.has(transferId)) send({ type: 'file-offer', to, transferId, ...sealed });
      });
      card.timer(OFFER_TIMEOUT_MS, () => card.settle('error', { error: 'No response' }));
    },
    [send, pull, open],
  );

  const decide = useCallback(
    (msg: FetchRequest): ServeDecision<string> => {
      const { transferId } = msg;
      const offer = offersRef.current.get(transferId);
      if (offer?.to !== msg.from) return { decline: 'unavailable' };
      offersRef.current.delete(transferId);
      const { files, card } = offer;
      card.clearTimer(); // the offer timeout
      card.patch({ status: 'connecting' });
      return {
        meta: transferId,
        start: () => ({
          payloads: files.map((file) => async () => file),
          throttle: throttleUpload,
          on: {
            progress: card.progress,
            payload: (index) => {
              const next = files[index + 1];
              if (next) card.patch({ fileIndex: index + 1, fileName: next.name });
            },
            done: () => card.settle('done', { bytesDone: offer.total }),
            end: (failure) =>
              failure.kind === 'error' ? card.settle('error', { error: failure.reason }) : card.settle('cancelled'),
          },
        }),
      };
    },
    [],
  );

  const handleDecline = useCallback(
    (transferId: string, from: PeerId) => {
      const offer = offersRef.current.get(transferId);
      if (offer?.to !== from) return;
      offersRef.current.delete(transferId);
      offer.card.settle('declined');
    },
    [],
  );

  return { sendFilesTo, decide, handleDecline };
}
