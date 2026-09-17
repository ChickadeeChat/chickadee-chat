import { useCallback, useEffect, useRef } from 'react';
import {
  sanitizeFileOfferFiles,
  sanitizeFileOfferMeta,
  sanitizeSaveFileName,
  type ClientMessage,
  type PeerId,
  type SpacePresence,
} from '@chickadee/shared';
import type { MessageListener } from './useSignaling';
import type { TransferStatus } from '../webrtc/fileTransferPolicy';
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
 * against links from both halves, and `file-cancel` can name a queued offer or a
 * live card.
 *
 * One dedicated WebRTC link per TRANSFER, carrying all of its files in
 * lock-step: a batch connects once, keyed by the batch id, and the first
 * failure ends the rest.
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
  const { transfers, transfersRef, linksRef, clearTimer, dismiss, settleCard, sendCancelSignal, destroyAll } = cards;

  const { sendFilesTo, startSend } = useFileSend({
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
  } = useFileReceive({
    store: cards,
    send,
    iceServers,
    windowFocusedRef,
  });

  const cancel = useCallback(
    (id: string) => {
      // {t:'cancel'} rides the open channel; the signal covers the phases before it.
      linksRef.current.get(id)?.cancel();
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
            files = sanitized.map((f) => ({ ...f, name: sanitizeSaveFileName(f.name) }));
          }
          const id = msg.transferId;
          if (isKnownOffer(id) || transfersRef.current.some((t) => t.id === id)) return;
          const presence = spacePresenceRef.current.find((p) => p.peer.id === msg.from);
          const offer: IncomingOffer = {
            transferId: id,
            fromPeerId: msg.from,
            fromUserId: presence?.peer.userId ?? '',
            fromName: presence?.peer.displayName ?? 'Someone',
            // Shown as it will be saved, so an invisible character can't dress
            // up an .exe as something else in the prompt.
            name: sanitizeSaveFileName(meta.name),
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
          startSend(id);
          break;
        }
        case 'file-signal':
          void linksRef.current.get(msg.transferId)?.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
          break;
        case 'file-cancel': {
          const id = msg.transferId;
          if (handleSenderCancel(id)) return;
          if (transfersRef.current.some((t) => t.id === id)) settleCard(id, 'cancelled');
          break;
        }
        default:
          break;
      }
    });
  }, [subscribe, settleCard, clearTimer, isKnownOffer, receiveOffer, handleSenderCancel, startSend]);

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
