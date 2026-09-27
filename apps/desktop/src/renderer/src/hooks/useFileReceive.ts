import { useCallback, useRef, useState, type RefObject } from 'react';
import type { NonMirrorMessage, PeerId } from '@chickadee/shared';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import { batchFileIo, openSaveIo } from '../lib/saveIo';
import { declinesOffer } from '../lib/filePolicy';
import { readSetting, store } from '../lib/settings';
import { notify } from '../lib/notify';
import { downloadLimit } from '../lib/transferLimits';
import type { TransferCardStore } from './useTransferCards';
import type { IncomingOffer } from './useFileTransfers';
import type { PushPull } from './useFileSend';

export interface FileReceiveArgs {
  store: TransferCardStore;
  send: (message: NonMirrorMessage) => void;
  pull: PushPull;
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
  /** Consume the sender's cancel for a still-queued offer. False = not ours. */
  handleSenderCancel: (id: string, from: PeerId) => boolean;
}

/**
 * The receiving half: the one-at-a-time offer prompt, the trusted-sender
 * auto-accept, and accepting by pulling the offer's files to disk through main.
 *
 * A trusted sender skips the prompt; any failure to start the dialog-less save
 * falls back to the normal prompt, NEVER a silent decline.
 */
export function useFileReceive(args: FileReceiveArgs): FileReceive {
  const { store: cards, send, pull, windowFocusedRef } = args;
  const { addCard, track, patch, settleCard, handleProgress } = cards;

  const [offerQueue, setOfferQueue] = useState<IncomingOffer[]>([]);
  // True while the head offer is at a native dialog (Save As / folder pick):
  // hides the Modal (one dialog at a time) and blocks the next offer.
  const [deciding, setDeciding] = useState(false);
  /** Offers cancelled by the sender while our save/folder dialog was open. */
  const cancelledWhileDecidingRef = useRef(new Set<string>());
  const decidingRef = useRef(false);
  const offerQueueRef = useRef(offerQueue);
  offerQueueRef.current = offerQueue;

  const decline = useCallback(
    (offer: IncomingOffer) => send({ type: 'file-cancel', to: offer.fromPeerId, transferId: offer.transferId }),
    [send],
  );

  /**
   * Accepts by pulling the offer from the session it came from. Main already
   * holds the destination: the open save for a single file, the authorized
   * folder for a batch.
   */
  const startReceive = useCallback(
    (offer: IncomingOffer, bridge: Window['chickadee']['fileTransfer']) => {
      const { transferId: id, files, size } = offer;
      addCard({
        id,
        direction: 'receive',
        peerName: offer.fromName,
        fileName: files ? files[0].name : offer.name,
        size,
        bytesDone: 0,
        rateBps: 0,
        status: 'connecting',
        ...(files ? { fileIndex: 0, fileCount: files.length } : {}),
      });
      const requestId = pull.request({
        to: offer.fromPeerId,
        body: { transferId: id },
        payloads: files
          ? files.map((f, index) => ({ size: f.size, io: batchFileIo(bridge, id, index, f.name) }))
          : [{ size, io: openSaveIo(bridge, id) }],
        rateLimit: downloadLimit,
        on: {
          progress: (bytes) => handleProgress(id, size, bytes),
          payload: (index) => {
            const next = files?.[index + 1];
            if (next) patch(id, { fileIndex: index + 1, fileName: next.name });
          },
          done: () => settleCard(id, 'done', { bytesDone: size, canReveal: true }),
          fail: (failure) =>
            failure.kind === 'declined'
              ? settleCard(id, 'cancelled')
              : settleCard(id, 'error', {
                  error: failure.kind === 'timeout' ? `${offer.fromName} did not respond` : failure.reason,
                }),
        },
      });
      track(id, {
        // However the card settled, a cancel included, its request ends with it.
        settled: () => {
          pull.cancel(requestId);
          if (files) void bridge.releaseBatch(id).catch(() => undefined);
        },
      });
    },
    [pull, addCard, track, patch, settleCard, handleProgress],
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
      startReceive(offer, bridge);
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
    [enqueueOffer, startReceive],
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
        decline(offer);
        removeOffer(id);
      } else {
        startReceive(offer, bridge);
        removeOffer(id);
      }
      decidingRef.current = false;
      setDeciding(false);
    })();
  }, [decline, removeOffer, startReceive]);

  const declineIncoming = useCallback(() => {
    const offer = offerQueueRef.current[0];
    if (!offer || decidingRef.current) return;
    decline(offer);
    removeOffer(offer.transferId);
  }, [decline, removeOffer]);

  const receiveOffer = useCallback(
    (offer: IncomingOffer) => {
      const trusted =
        offer.fromUserId !== '' && store.getAutoAcceptUsers().some((u) => u.userId === offer.fromUserId);
      if (declinesOffer(readSetting('incomingFiles'), trusted)) {
        decline(offer);
        return;
      }
      if (trusted && store.getAutoAcceptEnabled()) void autoAccept(offer);
      else enqueueOffer(offer);
    },
    [decline, autoAccept, enqueueOffer],
  );

  const isKnownOffer = useCallback((id: string) => offerQueueRef.current.some((o) => o.transferId === id), []);

  const handleSenderCancel = useCallback(
    (id: string, from: PeerId): boolean => {
      if (offerQueueRef.current.find((o) => o.transferId === id)?.fromPeerId !== from) return false;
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
