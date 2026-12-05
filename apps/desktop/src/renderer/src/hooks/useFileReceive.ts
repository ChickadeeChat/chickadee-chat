import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { NonMirrorMessage, PeerId } from '@chickadee/shared';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import { batchFileIo, claimDestination, openSaveIo, releaseDestination } from '../lib/saveIo';
import { MAX_QUEUED_OFFERS_PER_SENDER, declinesOffer } from '../lib/filePolicy';
import { trustedSenders } from '../lib/personLists';
import { readSetting, store } from '../lib/settings';
import { notify } from '../lib/notify';
import { playCue } from '../lib/sfx';
import { allowsDirectLink } from '../lib/spaceCipher';
import { downloadLimit } from '../lib/transferLimits';
import type { TransferCardStore, TransferHooks } from './useTransferCards';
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
  /** `onReceiving` runs only once the destination is claimed and the receive starts. */
  acceptIncoming: (onReceiving?: (offer: IncomingOffer) => void) => void;
  declineIncoming: () => void;
  /** Route a fresh offer: declined if "Who can send me files" refuses it, else trusted senders skip the prompt. */
  receiveOffer: (offer: IncomingOffer) => void;
  /** True when this id is already queued: the dispatch's duplicate guard. */
  isKnownOffer: (id: string) => boolean;
  /** Consume the sender's cancel for a still-queued offer. False = not ours. */
  handleSenderCancel: (id: string, from: PeerId) => boolean;
}

type FileTransferBridge = Window['chickadee']['fileTransfer'];

/** The offer toast's buttons, by index: 0 saves without a dialog, 1 declines. */
const OFFER_ACTIONS = ['Save', 'Decline'];

/** Where an offer lands: its one file's save, or its batch's folder. */
function claimFor(bridge: FileTransferBridge, offer: IncomingOffer, ask: boolean) {
  return claimDestination(bridge, offer.transferId, { single: !offer.files, ask, name: offer.name, bytes: offer.size });
}

const noRoom = (offer: IncomingOffer): string => `Not enough disk space (${formatBytes(offer.size)} needed)`;

/**
 * The receiving half: the one-at-a-time offer prompt, the trusted-sender
 * auto-accept, and accepting by pulling the offer's files to disk through main.
 *
 * A trusted sender skips the prompt; any failure to start the dialog-less save
 * falls back to the normal prompt, NEVER a silent decline.
 */
export function useFileReceive(args: FileReceiveArgs): FileReceive {
  const { store: cards, send, pull, windowFocusedRef } = args;
  const { open } = cards;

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

  const openReceiveCard = useCallback(
    (offer: IncomingOffer, hooks?: TransferHooks) =>
      open(
        {
          id: offer.transferId,
          direction: 'receive',
          peerName: offer.fromName,
          fileName: offer.files ? offer.files[0].name : offer.name,
          size: offer.size,
          bytesDone: 0,
          rateBps: 0,
          status: 'connecting',
          ...(offer.files ? { fileIndex: 0, fileCount: offer.files.length } : {}),
        },
        hooks,
      ),
    [open],
  );

  /**
   * Accepts by pulling the offer from the session it came from. Main already
   * holds the destination: the open save for a single file, the authorized
   * folder for a batch.
   */
  const startReceive = useCallback(
    (offer: IncomingOffer, bridge: FileTransferBridge) => {
      const { transferId: id, files, size } = offer;
      let requestId: string | undefined;
      const card = openReceiveCard(offer, {
        // However the card settled, a cancel included, its request ends with it.
        settled: () => {
          if (requestId) pull.cancel(requestId);
          if (files) void bridge.releaseBatch(id).catch(() => undefined);
        },
      });
      requestId = pull.request({
        to: offer.fromPeerId,
        body: { transferId: id },
        payloads: files
          ? files.map((f, index) => ({ size: f.size, io: batchFileIo(bridge, id, index, f.name) }))
          : [{ size, io: openSaveIo(bridge, id) }],
        rateLimit: downloadLimit,
        on: {
          progress: card.progress,
          payload: (index) => {
            const next = files?.[index + 1];
            if (next) card.patch({ fileIndex: index + 1, fileName: next.name });
          },
          done: () => card.settle('done', { bytesDone: size, canReveal: true }),
          fail: (failure) =>
            failure.kind === 'declined'
              ? card.settle('cancelled')
              : card.settle('error', {
                  error: failure.kind === 'timeout' ? `${offer.fromName} did not respond` : failure.reason,
                }),
        },
      });
    },
    [pull, openReceiveCard],
  );

  const removeOffer = useCallback((id: string) => {
    setOfferQueue((prev) => prev.filter((o) => o.transferId !== id));
    window.chickadee?.notifications.close(id);
  }, []);

  /** Queue an offer for the manual prompt; notify if the window is unfocused. */
  const enqueueOffer = useCallback((offer: IncomingOffer) => {
    // Ahead of the render, so an offer arriving in the same tick sees this one queued.
    offerQueueRef.current = [...offerQueueRef.current, offer];
    setOfferQueue((prev) => [...prev, offer]);
    playCue('file-offer');
    if (!windowFocusedRef.current) {
      notify(
        'transfer',
        'Incoming file',
        offer.files
          ? `${offer.fromName} wants to send you ${offer.files.length} files (${formatBytes(offer.size)})`
          : `${offer.fromName} wants to send you ${offer.name} (${formatBytes(offer.size)})`,
        { id: offer.transferId, actions: OFFER_ACTIONS },
      );
    }
  }, []);

  /**
   * Trusted-sender path, and the offer toast's Save: claim the dialog-less
   * save, then accept without prompting. Any failure leaves the offer at the
   * manual prompt (never a silent decline), a lack of room included: its Save As
   * can pick another drive. Its toast offers no Save, which would only fail the
   * same way, and says why, because a press reveals no window.
   */
  const autoAccept = useCallback(
    async (offer: IncomingOffer) => {
      const bridge = window.chickadee?.fileTransfer;
      const claim = bridge ? await claimFor(bridge, offer, false) : 'refused';
      if (!bridge || claim !== 'ok') {
        setOfferQueue((prev) => [...prev, offer]);
        playCue('transfer-failed');
        if (!windowFocusedRef.current) {
          notify(
            'transfer',
            `Couldn't save ${offer.files ? `${offer.files.length} files` : offer.name}`,
            `${claim === 'full' ? `${noRoom(offer)} · ` : ''}Open Chickadee to choose a folder`,
            { id: offer.transferId },
          );
        }
        return;
      }
      startReceive(offer, bridge);
      // The toast is the only sign it began, but only while the progress card can't be seen.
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
    [startReceive],
  );

  const acceptIncoming = useCallback((onReceiving?: (offer: IncomingOffer) => void) => {
    const offer = offerQueueRef.current[0];
    if (!offer || decidingRef.current) return;
    decidingRef.current = true;
    setDeciding(true);
    void (async () => {
      const id = offer.transferId;
      const bridge = window.chickadee?.fileTransfer;
      // Behind the native dialog: Save As for a single file, one folder pick for a batch.
      const claim = bridge ? await claimFor(bridge, offer, true) : 'refused';
      if (cancelledWhileDecidingRef.current.delete(id)) {
        // Sender gave up while our dialog was open; the offer is already out
        // of the queue: drop whatever authorization we just acquired.
        if (bridge && claim === 'ok') releaseDestination(bridge, id, !offer.files);
      } else if (bridge && claim === 'ok') {
        startReceive(offer, bridge);
        removeOffer(id);
        onReceiving?.(offer);
      } else {
        // A closed dialog (or no preload bridge) declines, and so does a
        // destination short of room, on a card that says so.
        decline(offer);
        removeOffer(id);
        if (claim === 'full') {
          openReceiveCard(offer).settle('error', { error: noRoom(offer) });
        }
      }
      decidingRef.current = false;
      setDeciding(false);
    })();
  }, [decline, removeOffer, startReceive, openReceiveCard]);

  const declineIncoming = useCallback(() => {
    const offer = offerQueueRef.current[0];
    if (!offer || decidingRef.current) return;
    decline(offer);
    removeOffer(offer.transferId);
  }, [decline, removeOffer]);

  const receiveOffer = useCallback(
    (offer: IncomingOffer) => {
      if (!allowsDirectLink(offer.fromPeerId)) {
        decline(offer);
        return;
      }
      const trusted = offer.fromUserId !== '' && trustedSenders.has(offer.fromUserId);
      if (declinesOffer(readSetting('incomingFiles'), trusted)) {
        decline(offer);
        return;
      }
      if (trusted && store.getAutoAcceptEnabled()) void autoAccept(offer);
      else if (offerQueueRef.current.filter((o) => o.fromPeerId === offer.fromPeerId).length >= MAX_QUEUED_OFFERS_PER_SENDER) decline(offer);
      else enqueueOffer(offer);
    },
    [decline, autoAccept, enqueueOffer],
  );

  useEffect(
    () =>
      window.chickadee?.notifications.onAction((id, action) => {
        if (typeof action !== 'number') return;
        const offer = offerQueueRef.current.find((o) => o.transferId === id);
        // The head offer at its Save As dialog is already being decided.
        if (!offer || (decidingRef.current && offerQueueRef.current[0] === offer)) return;
        removeOffer(id);
        if (action === 0) void autoAccept(offer);
        else decline(offer);
      }),
    [autoAccept, decline, removeOffer],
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
