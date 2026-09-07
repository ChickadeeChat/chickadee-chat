import { useCallback, useEffect, useRef } from 'react';
import {
  sanitizeFileOfferFiles,
  sanitizeFileOfferMeta,
  type ClientMessage,
  type PeerId,
  type SpacePresence,
} from '@chickadee/shared';
import type { MessageListener } from './useSignaling';
import { createSendLink } from '../webrtc/fileTransferLink';
import { parseBatchFileId, type TransferStatus } from '../webrtc/fileTransferPolicy';
import { useTransferCards, type TransferCard } from './useTransferCards';
import { useFileSend } from './useFileSend';
import { useFileReceive } from './useFileReceive';

export type { TransferCard } from './useTransferCards';

/** An inbound file-offer awaiting the user's accept/decline (drives the Modal). */
export interface IncomingOffer {
  transferId: string;
  fromPeerId: PeerId;
  /** Sender's stable userId ('' when presence couldn't resolve it — hides the trust checkbox). */
  fromUserId: string;
  fromName: string;
  /** Single file's name / the batch's first file name. */
  name: string;
  /** Total bytes (batches: recomputed sum, not the wire summary). */
  size: number;
  /** Present = multi-file batch. */
  files?: { name: string; size: number }[];
}

export interface FileTransfersArgs {
  spacePresence: SpacePresence[];
  send: (message: ClientMessage) => void;
  subscribe: (listener: MessageListener) => () => void;
  iceServers: RTCIceServer[];
  /** Gates the incoming-offer notification (only fired while unfocused). */
  windowFocused: boolean;
  /** Fired once per transfer/batch reaching a terminal status (for the done/failed SFX cue). */
  onSettled?: (status: TransferStatus) => void;
}

export interface FileTransfers {
  transfers: TransferCard[];
  /** Head of the incoming-offer queue (one prompt at a time), or null. */
  incomingOffer: IncomingOffer | null;
  /** Send file(s) to a space member; more than one file becomes a batch. */
  sendFilesTo: (userId: string, files: File[]) => void;
  acceptIncoming: () => void;
  declineIncoming: () => void;
  cancel: (transferId: string) => void;
  dismiss: (transferId: string) => void;
  showInFolder: (transferId: string) => void;
}

/**
 * Composes the card store with the two directions and owns the signaling
 * dispatch, which is the one part belonging to neither: `file-signal` resolves
 * against links from both halves, and `file-cancel` can name a queued offer, a
 * live card, or a batch's derived per-file id.
 *
 * One dedicated WebRTC link per FILE — the engine stays single-file, and
 * multi-file batches are pure orchestration on top: one offer/answer keyed by
 * the batch id, then files run sequentially over links keyed by DERIVED ids
 * `${batchId}:${index}`, first failure aborting the rest.
 *
 * Handshake messages address the session ids captured at offer time, so a peer
 * reconnecting mid-handshake times out by design (accepted). An already-open
 * DataChannel is unaffected by signaling churn — the point of the dedicated link.
 */
export function useFileTransfers(args: FileTransfersArgs): FileTransfers {
  const { send, subscribe, iceServers, onSettled } = args;

  // Mirrored so the once-attached subscribe handler and async flows read fresh
  // values without re-subscribing (useStageSpotlight's peersRef pattern).
  const spacePresenceRef = useRef(args.spacePresence);
  spacePresenceRef.current = args.spacePresence;
  const windowFocusedRef = useRef(args.windowFocused);
  windowFocusedRef.current = args.windowFocused;

  const cards = useTransferCards({ send, onSettled });
  const {
    transfers,
    transfersRef,
    linksRef,
    filesRef,
    sendBatchesRef,
    peerSessionRef,
    clearTimer,
    patch,
    dismiss,
    settleCard,
    sendCancelSignal,
    linkCallbacks,
    destroyAll,
  } = cards;

  const { sendFilesTo, startNextBatchFile } = useFileSend({
    store: cards,
    send,
    iceServers,
    spacePresenceRef,
  });

  const {
    incomingOffer,
    acceptIncoming,
    declineIncoming,
    receiveOffer,
    isKnownOffer,
    handleSenderCancel,
    createBatchReceiveLink,
  } = useFileReceive({
    store: cards,
    send,
    iceServers,
    windowFocusedRef,
  });

  const cancel = useCallback(
    (id: string) => {
      // Cancel the live channel(s): the plain link for singles, the active
      // derived-id link for batches ({t:'cancel'} rides the open channel).
      const prefix = `${id}:`;
      for (const [linkId, link] of linksRef.current) {
        if (linkId === id || linkId.startsWith(prefix)) link.cancel();
      }
      sendCancelSignal(id, 'cancelled');
      settleCard(id, 'cancelled');
    },
    [sendCancelSignal, settleCard],
  );

  const showInFolder = useCallback((id: string) => {
    void window.chickadee?.fileTransfer?.showInFolder(id).catch(() => undefined);
  }, []);

  // The signaling side of the handshake. Attached once per subscribe identity;
  // everything mutable is read through refs.
  useEffect(() => {
    return subscribe((msg) => {
      switch (msg.type) {
        case 'file-offer': {
          const meta = sanitizeFileOfferMeta(msg.name, msg.size);
          if (!meta) return;
          let files: { name: string; size: number }[] | undefined;
          if (msg.files !== undefined) {
            const sanitized = sanitizeFileOfferFiles(msg.files);
            if (!sanitized) return;
            files = sanitized;
          }
          const id = msg.transferId;
          if (isKnownOffer(id) || transfersRef.current.some((t) => t.id === id)) return;
          const presence = spacePresenceRef.current.find((p) => p.peer.id === msg.from);
          const offer: IncomingOffer = {
            transferId: id,
            fromPeerId: msg.from,
            fromUserId: presence?.peer.userId ?? '',
            fromName: presence?.peer.displayName ?? 'Someone',
            name: meta.name,
            size: files ? files.reduce((sum, f) => sum + f.size, 0) : meta.size,
            files,
          };
          receiveOffer(offer);
          break;
        }
        case 'file-answer': {
          const id = msg.transferId;
          const card = transfersRef.current.find((t) => t.id === id);
          if (!card || card.direction !== 'send' || card.status !== 'awaiting-accept') return;
          if (!msg.accept) {
            settleCard(id, 'declined');
            return;
          }
          clearTimer(id); // the offer timeout
          if (sendBatchesRef.current.has(id)) {
            patch(id, { status: 'connecting' });
            startNextBatchFile(id);
            return;
          }
          const file = filesRef.current.get(id);
          const to = peerSessionRef.current.get(id);
          if (!file || !to) return;
          linksRef.current.set(
            id,
            createSendLink({
              transferId: id,
              payloads: [async () => file],
              iceServers,
              sendSignal: (payload) => send({ type: 'file-signal', to, transferId: id, ...payload }),
              cb: linkCallbacks(id, file.size),
            }),
          );
          patch(id, { status: 'connecting' });
          break;
        }
        case 'file-signal': {
          const id = msg.transferId;
          let link = linksRef.current.get(id);
          if (!link) {
            // A batch file's first signal creates its receive link on demand.
            const parsed = parseBatchFileId(id);
            if (parsed) link = createBatchReceiveLink(parsed.batchId, parsed.index, id) ?? undefined;
          }
          if (link) void link.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
          break;
        }
        case 'file-cancel': {
          const id = msg.transferId;
          if (handleSenderCancel(id)) return;
          if (transfersRef.current.some((t) => t.id === id)) {
            settleCard(id, 'cancelled');
            return;
          }
          // A derived per-file id maps to its batch's card.
          const parsed = parseBatchFileId(id);
          if (parsed && transfersRef.current.some((t) => t.id === parsed.batchId)) {
            settleCard(parsed.batchId, 'cancelled');
          }
          break;
        }
        default:
          break;
      }
    });
  }, [
    subscribe,
    send,
    iceServers,
    linkCallbacks,
    patch,
    settleCard,
    clearTimer,
    isKnownOffer,
    receiveOffer,
    handleSenderCancel,
    startNextBatchFile,
    createBatchReceiveLink,
  ]);

  // Teardown on unmount: close every live link (receivers abort their .part via
  // the link's own close path) and drop all timers.
  useEffect(() => destroyAll, [destroyAll]);

  return {
    transfers,
    incomingOffer,
    sendFilesTo,
    acceptIncoming,
    declineIncoming,
    cancel,
    dismiss,
    showInFolder,
  };
}
