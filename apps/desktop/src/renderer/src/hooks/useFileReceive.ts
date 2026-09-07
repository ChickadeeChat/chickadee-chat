import { useCallback, useRef, useState, type RefObject } from 'react';
import type { ClientMessage } from '@chickadee/shared';
import { createReceiveLink, type FileLink } from '../webrtc/fileTransferLink';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import type { ReceiverIo } from '../webrtc/transferQueue';
import { store } from '../lib/settings';
import { notify } from '../lib/notify';
import type { TransferCardStore } from './useTransferCards';
import type { IncomingOffer } from './useFileTransfers';

export interface FileReceiveArgs {
  store: TransferCardStore;
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
  windowFocusedRef: RefObject<boolean>;
}

export interface FileReceive {
  /** Head of the offer queue, or null while a native dialog is open. */
  incomingOffer: IncomingOffer | null;
  acceptIncoming: () => void;
  declineIncoming: () => void;
  /** Route a fresh offer: trusted senders skip the prompt, everyone else queues. */
  receiveOffer: (offer: IncomingOffer) => void;
  /** True when this id is already queued — the dispatch's duplicate guard. */
  isKnownOffer: (id: string) => boolean;
  /** Consume a sender's cancel for a still-queued offer. False = not ours. */
  handleSenderCancel: (id: string) => boolean;
  /** A batch file's first signal creates its receive link on demand. */
  createBatchReceiveLink: (batchId: string, index: number, fileId: string) => FileLink | null;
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
  const {
    linksRef,
    recvBatchesRef,
    peerSessionRef,
    addCard,
    patch,
    settleCard,
    sendCancelSignal,
    handleProgress,
    linkCallbacks,
  } = cards;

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
   * Lazily create the receive link for one batch file when its first
   * file-signal arrives. Synchronous — the save stream itself opens lazily in
   * main on the first write (or at finish, for zero-byte files), so there is
   * no SDP-vs-registration race and no pile of idle PeerConnections.
   */
  const createBatchReceiveLink = useCallback(
    (batchId: string, index: number, fileId: string): FileLink | null => {
      const batch = recvBatchesRef.current.get(batchId);
      const bridge = window.chickadee?.fileTransfer;
      const meta = batch?.files[index];
      if (!batch || !bridge || !meta || batch.started.has(index)) return null;
      batch.started.add(index);
      let opened = false;
      const ensureStream = async (): Promise<void> => {
        if (opened) return;
        const name = await bridge.beginBatchFileSave(batchId, fileId, meta.name);
        if (name == null) throw new Error('save rejected');
        opened = true;
      };
      const io: ReceiverIo = {
        write: async (chunk) => {
          await ensureStream();
          return bridge.writeChunk(fileId, chunk);
        },
        finish: async () => {
          await ensureStream(); // zero-byte file: no writes ever happened
          await bridge.endSave(fileId);
        },
        abort: () => (opened ? bridge.abortSave(fileId) : Promise.resolve()),
      };
      const link = createReceiveLink({
        transferId: fileId,
        payloads: [{ size: meta.size, io }],
        iceServers,
        sendSignal: (payload) =>
          send({ type: 'file-signal', to: batch.from, transferId: fileId, ...payload }),
        cb: {
          onProgress: (bytes) => {
            const b = recvBatchesRef.current.get(batchId);
            if (!b) return;
            handleProgress(batchId, b.total, b.doneBytes + bytes, { fileIndex: index, fileName: meta.name });
          },
          onDone: () => {
            const b = recvBatchesRef.current.get(batchId);
            if (!b) return;
            linksRef.current.get(fileId)?.close();
            linksRef.current.delete(fileId);
            b.doneCount += 1;
            b.doneBytes += meta.size;
            if (b.doneCount >= b.files.length) {
              settleCard(batchId, 'done', { bytesDone: b.doneBytes, canReveal: true });
            } else {
              patch(batchId, { bytesDone: b.doneBytes });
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
      return link;
    },
    [iceServers, send, handleProgress, settleCard, patch, sendCancelSignal],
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
      peerSessionRef.current.set(id, offer.fromPeerId);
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
    [send],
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
          if (offer.files) {
            ok = (await bridge.authorizeAutoBatch(id)) != null;
            if (ok) {
              recvBatchesRef.current.set(id, {
                files: offer.files,
                from: offer.fromPeerId,
                started: new Set(),
                doneCount: 0,
                doneBytes: 0,
                total: offer.size,
              });
            }
          } else {
            ok = (await bridge.beginAutoSave(id, offer.name)) != null;
            if (ok) {
              const io: ReceiverIo = {
                write: (chunk) => bridge.writeChunk(id, chunk),
                finish: async () => {
                  await bridge.endSave(id);
                },
                abort: () => bridge.abortSave(id),
              };
              linksRef.current.set(
                id,
                createReceiveLink({
                  transferId: id,
                  payloads: [{ size: offer.size, io }],
                  iceServers,
                  sendSignal: (payload) =>
                    send({ type: 'file-signal', to: offer.fromPeerId, transferId: id, ...payload }),
                  cb: linkCallbacks(id, offer.size, { canReveal: true }),
                }),
              );
            }
          }
        } catch {
          ok = false;
        }
      }
      if (!ok) {
        enqueueOffer(offer);
        return;
      }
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
    [iceServers, send, linkCallbacks, enqueueOffer, startReceive],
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
      let batchDirOk = false;
      if (bridge) {
        try {
          if (offer.files) {
            batchDirOk = (await bridge.beginBatchSave(id)) != null;
            authorized = batchDirOk;
          } else {
            authorized = (await bridge.beginSave(id, offer.name)) != null;
          }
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
      } else if (!authorized) {
        // Dialog cancelled (or no preload bridge): treat as a decline.
        send({ type: 'file-answer', to: offer.fromPeerId, transferId: id, accept: false });
        removeOffer(id);
      } else {
        if (offer.files && batchDirOk) {
          recvBatchesRef.current.set(id, {
            files: offer.files,
            from: offer.fromPeerId,
            started: new Set(),
            doneCount: 0,
            doneBytes: 0,
            total: offer.size,
          });
        } else if (!offer.files && bridge) {
          const io: ReceiverIo = {
            write: (chunk) => bridge.writeChunk(id, chunk),
            finish: async () => {
              await bridge.endSave(id);
            },
            abort: () => bridge.abortSave(id),
          };
          // Create the link before answering so the sender's SDP can't race
          // the handler registration.
          linksRef.current.set(
            id,
            createReceiveLink({
              transferId: id,
              payloads: [{ size: offer.size, io }],
              iceServers,
              sendSignal: (payload) =>
                send({ type: 'file-signal', to: offer.fromPeerId, transferId: id, ...payload }),
              cb: linkCallbacks(id, offer.size, { canReveal: true }),
            }),
          );
        }
        startReceive(offer);
        removeOffer(id);
      }
      decidingRef.current = false;
      setDeciding(false);
    })();
  }, [send, iceServers, linkCallbacks, removeOffer, startReceive]);

  const declineIncoming = useCallback(() => {
    const offer = offerQueueRef.current[0];
    if (!offer || decidingRef.current) return;
    send({ type: 'file-answer', to: offer.fromPeerId, transferId: offer.transferId, accept: false });
    removeOffer(offer.transferId);
  }, [send, removeOffer]);

  const receiveOffer = useCallback(
    (offer: IncomingOffer) => {
      const trusted =
        offer.fromUserId !== '' &&
        store.getAutoAcceptEnabled() &&
        store.getAutoAcceptUsers().some((u) => u.userId === offer.fromUserId);
      if (trusted) void autoAccept(offer);
      else enqueueOffer(offer);
    },
    [autoAccept, enqueueOffer],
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
    createBatchReceiveLink,
  };
}
