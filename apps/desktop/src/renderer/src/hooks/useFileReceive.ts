import { useCallback, useRef, useState, type RefObject } from 'react';
import type { NonMirrorMessage } from '@chickadee/shared';
import { createReceiveLink } from '../webrtc/fileTransferLink';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import { batchFileIo, openSaveIo } from '../lib/saveIo';
import { declinesOffer } from '../lib/filePolicy';
import { readSetting, store } from '../lib/settings';
import { notify } from '../lib/notify';
import { downloadLimit } from '../lib/transferLimits';
import { fileCancel, type TransferCardStore } from './useTransferCards';
import type { IncomingOffer } from './useFileTransfers';

export interface FileReceiveArgs {
  store: TransferCardStore;
  send: (message: NonMirrorMessage) => void;
  iceServers: RTCIceServer[];
  windowFocusedRef: RefObject<boolean>;
}

export interface FileReceive {
  /** Head of the offer queue, or null while a native dialog is open. */
  incomingOffer: IncomingOffer | null;
  acceptIncoming: () => void;
  declineIncoming: () => void;
  /** Route a fresh offer: declined if "Who can send me files" refuses it, else trusted senders skip the prompt. */
  receiveOffer: (offer: IncomingOffer) => void;
  /** True when this id is already queued — the dispatch's duplicate guard. */
  isKnownOffer: (id: string) => boolean;
  /** Consume a sender's cancel for a still-queued offer. False = not ours. */
  handleSenderCancel: (id: string) => boolean;
}

/**
 * The receiving half: the one-at-a-time offer prompt, the trusted-sender
 * auto-accept, and the links that write accepted bytes to disk through main.
 *
 * A trusted sender skips the prompt; any failure to start the dialog-less save
 * falls back to the normal prompt, NEVER a silent decline.
 */
export function useFileReceive(args: FileReceiveArgs): FileReceive {
  const { store: cards, send, iceServers, windowFocusedRef } = args;
  const { linksRef, batchFoldersRef, addCard, track, patch, linkCallbacks } = cards;

  const [offerQueue, setOfferQueue] = useState<IncomingOffer[]>([]);
  // True while the head offer is at a native dialog (Save As / folder pick):
  // hides the Modal (one dialog at a time) and blocks the next offer.
  const [deciding, setDeciding] = useState(false);
  /** Offers cancelled by the sender while our save/folder dialog was open. */
  const cancelledWhileDecidingRef = useRef(new Set<string>());
  const decidingRef = useRef(false);
  const offerQueueRef = useRef(offerQueue);
  offerQueueRef.current = offerQueue;

  /**
   * Created before the answer goes out, so the sender's SDP can't race the
   * handler registration. Main already holds the destination: the open save
   * for a single file, the authorized folder for a batch.
   */
  const openLink = useCallback(
    (offer: IncomingOffer, bridge: Window['chickadee']['fileTransfer']) => {
      const id = offer.transferId;
      const { files } = offer;
      if (files) batchFoldersRef.current.add(id);
      const cb = linkCallbacks(id, offer.size, { canReveal: true });
      linksRef.current.set(
        id,
        createReceiveLink({
          transferId: id,
          payloads: files
            ? files.map((f, index) => ({ size: f.size, io: batchFileIo(bridge, id, index, f.name) }))
            : [{ size: offer.size, io: openSaveIo(bridge, id) }],
          iceServers,
          sendSignal: (payload) => send({ type: 'file-signal', to: offer.fromPeerId, transferId: id, ...payload }),
          rateLimit: downloadLimit,
          cb: {
            ...cb,
            onPayload: (index) => {
              const next = files?.[index + 1];
              if (next) patch(id, { fileIndex: index + 1, fileName: next.name });
            },
          },
        }),
      );
    },
    [iceServers, send, linkCallbacks, patch],
  );

  const removeOffer = useCallback((id: string) => {
    setOfferQueue((prev) => prev.filter((o) => o.transferId !== id));
  }, []);

  /** Queue an offer for the manual prompt; notify if the window is unfocused. */
  const enqueueOffer = useCallback((offer: IncomingOffer) => {
    setOfferQueue((prev) => [...prev, offer]);
    if (!windowFocusedRef.current) {
      notify(
        'transfer',
        'Incoming file',
        offer.files
          ? `${offer.fromName} wants to send you ${offer.files.length} files (${formatBytes(offer.size)})`
          : `${offer.fromName} wants to send you ${offer.name} (${formatBytes(offer.size)})`,
      );
    }
  }, []);

  /** Register the accepted receive side of an offer and answer the sender. */
  const startReceive = useCallback(
    (offer: IncomingOffer) => {
      const id = offer.transferId;
      track(id, { cancel: fileCancel(send, offer.fromPeerId, id) });
      addCard(
        {
          id,
          direction: 'receive',
          peerName: offer.fromName,
          fileName: offer.files ? offer.files[0].name : offer.name,
          size: offer.size,
          bytesDone: 0,
          rateBps: 0,
          status: 'connecting',
          ...(offer.files ? { fileIndex: 0, fileCount: offer.files.length } : {}),
        },
      );
      send({ type: 'file-answer', to: offer.fromPeerId, transferId: id, accept: true });
    },
    [send, addCard, track],
  );

  /**
   * Trusted-sender path: authorize the dialog-less save, then accept without
   * prompting. Any failure falls back to the manual prompt (never a silent
   * decline).
   */
  const autoAccept = useCallback(
    async (offer: IncomingOffer) => {
      const bridge = window.chickadee?.fileTransfer;
      const id = offer.transferId;
      let ok = false;
      if (bridge) {
        try {
          ok = offer.files
            ? (await bridge.authorizeAutoBatch(id)) != null
            : (await bridge.beginAutoSave(id, offer.name)) != null;
        } catch {
          ok = false;
        }
      }
      if (!ok || !bridge) {
        enqueueOffer(offer);
        return;
      }
      openLink(offer, bridge);
      startReceive(offer);
      // A background action the user never clicked, so the toast is the only
      // sign it began — but only while the progress card can't be seen.
      if (!windowFocusedRef.current) {
        notify(
          'transfer',
          'Receiving files',
          offer.files
            ? `Receiving ${offer.files.length} files from ${offer.fromName} (${formatBytes(offer.size)})`
            : `Receiving ${offer.name} from ${offer.fromName} (${formatBytes(offer.size)})`,
        );
      }
    },
    [openLink, enqueueOffer, startReceive],
  );

  const acceptIncoming = useCallback(() => {
    const offer = offerQueueRef.current[0];
    if (!offer || decidingRef.current) return;
    decidingRef.current = true;
    setDeciding(true);
    void (async () => {
      const id = offer.transferId;
      const bridge = window.chickadee?.fileTransfer;
      // Authorize the destination behind the native dialog: Save As for a
      // single file, one folder pick for a batch.
      let authorized = false;
      if (bridge) {
        try {
          authorized = offer.files
            ? (await bridge.beginBatchSave(id)) != null
            : (await bridge.beginSave(id, offer.name)) != null;
        } catch {
          authorized = false;
        }
      }
      const wasCancelled = cancelledWhileDecidingRef.current.delete(id);
      if (wasCancelled) {
        // Sender gave up while our dialog was open; the offer is already out
        // of the queue — drop whatever authorization we just acquired.
        if (authorized && bridge) {
          void (offer.files ? bridge.releaseBatch(id) : bridge.abortSave(id)).catch(() => undefined);
        }
      } else if (!authorized || !bridge) {
        // Dialog cancelled (or no preload bridge): treat as a decline.
        send({ type: 'file-answer', to: offer.fromPeerId, transferId: id, accept: false });
        removeOffer(id);
      } else {
        openLink(offer, bridge);
        startReceive(offer);
        removeOffer(id);
      }
      decidingRef.current = false;
      setDeciding(false);
    })();
  }, [send, openLink, removeOffer, startReceive]);

  const declineIncoming = useCallback(() => {
    const offer = offerQueueRef.current[0];
    if (!offer || decidingRef.current) return;
    send({ type: 'file-answer', to: offer.fromPeerId, transferId: offer.transferId, accept: false });
    removeOffer(offer.transferId);
  }, [send, removeOffer]);

  const receiveOffer = useCallback(
    (offer: IncomingOffer) => {
      const trusted =
        offer.fromUserId !== '' && store.getAutoAcceptUsers().some((u) => u.userId === offer.fromUserId);
      if (declinesOffer(readSetting('incomingFiles'), trusted)) {
        send({ type: 'file-answer', to: offer.fromPeerId, transferId: offer.transferId, accept: false });
        return;
      }
      if (trusted && store.getAutoAcceptEnabled()) void autoAccept(offer);
      else enqueueOffer(offer);
    },
    [send, autoAccept, enqueueOffer],
  );

  const isKnownOffer = useCallback((id: string) => offerQueueRef.current.some((o) => o.transferId === id), []);

  const handleSenderCancel = useCallback(
    (id: string): boolean => {
      if (!offerQueueRef.current.some((o) => o.transferId === id)) return false;
      if (decidingRef.current && offerQueueRef.current[0]?.transferId === id) {
        cancelledWhileDecidingRef.current.add(id);
      }
      removeOffer(id);
      return true;
    },
    [removeOffer],
  );

  return {
    incomingOffer: deciding ? null : (offerQueue[0] ?? null),
    acceptIncoming,
    declineIncoming,
    receiveOffer,
    isKnownOffer,
    handleSenderCancel,
  };
}
