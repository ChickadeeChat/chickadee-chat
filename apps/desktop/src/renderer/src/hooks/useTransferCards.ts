import { useCallback, useRef, useState, type RefObject } from 'react';
import type { ClientMessage, PeerId } from '@chickadee/shared';
import type { FileLink } from '../webrtc/fileTransferLink';
import {
  dismissDelayMs,
  isTerminalStatus,
  updateRate,
  type RateSample,
  type TransferStatus,
} from '../webrtc/fileTransferPolicy';

/** One row in the floating transfer tray. */
export interface TransferCard {
  id: string;
  direction: 'send' | 'receive';
  peerName: string;
  /** Active file's name (batches update this as files progress). */
  fileName: string;
  /** Total bytes (batches: sum of all files). */
  size: number;
  bytesDone: number;
  rateBps: number;
  status: TransferStatus;
  error?: string;
  /** Receive + done: "Show in folder" is available. */
  canReveal?: boolean;
  /** Batch only: 0-based index of the active file. */
  fileIndex?: number;
  /** Batch only: number of files (absent = single-file transfer). */
  fileCount?: number;
}

export interface SendBatch {
  files: File[];
  to: PeerId;
  index: number;
  doneBytes: number;
  total: number;
}

export interface RecvBatch {
  files: { name: string; size: number }[];
  from: PeerId;
  started: Set<number>;
  doneCount: number;
  doneBytes: number;
  total: number;
}

export interface TransferCardStore {
  transfers: TransferCard[];
  /** Read inside the once-attached subscribe handler and async flows. */
  transfersRef: RefObject<TransferCard[]>;
  /** Live links keyed by transferId — for batches, by the derived per-file id. */
  linksRef: RefObject<Map<string, FileLink>>;
  filesRef: RefObject<Map<string, File>>;
  sendBatchesRef: RefObject<Map<string, SendBatch>>;
  recvBatchesRef: RefObject<Map<string, RecvBatch>>;
  peerSessionRef: RefObject<Map<string, PeerId>>;
  addCard: (card: TransferCard) => void;
  scheduleTimer: (id: string, ms: number, fn: () => void) => void;
  clearTimer: (id: string) => void;
  patch: (id: string, partial: Partial<TransferCard>) => void;
  dismiss: (id: string) => void;
  settleCard: (id: string, status: TransferStatus, extra?: Partial<TransferCard>) => void;
  sendCancelSignal: (id: string, reason?: string) => void;
  handleProgress: (id: string, totalSize: number, bytes: number, extra?: Partial<TransferCard>) => void;
  /** The four link callbacks every transfer wires, in either direction. */
  linkCallbacks: (id: string, size: number, extraOnDone?: Partial<TransferCard>) => {
    onProgress: (bytes: number) => void;
    onDone: () => void;
    onError: (reason: string) => void;
    onPeerCancel: () => void;
  };
  /** Closes every live link and cancels every armed timer (unmount). */
  destroyAll: () => void;
}

export interface TransferCardStoreArgs {
  send: (message: ClientMessage) => void;
  onSettled?: (status: TransferStatus) => void;
}

/**
 * The transfer tray's cards and the imperative bookkeeping that rides alongside
 * them — live links, batch state, rate samples and auto-dismiss timers. Both
 * directions share it: a card is a card whichever way the bytes flow, and
 * cleanup has to reach a batch's derived per-file links either way.
 *
 * Imperative objects stay in refs, mirroring usePeerMesh.
 */
export function useTransferCards(args: TransferCardStoreArgs): TransferCardStore {
  const { send, onSettled } = args;
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  const [transfers, setTransfers] = useState<TransferCard[]>([]);
  const transfersRef = useRef(transfers);
  transfersRef.current = transfers;

  const linksRef = useRef(new Map<string, FileLink>());
  const filesRef = useRef(new Map<string, File>());
  const sendBatchesRef = useRef(new Map<string, SendBatch>());
  const recvBatchesRef = useRef(new Map<string, RecvBatch>());
  const peerSessionRef = useRef(new Map<string, PeerId>());
  const ratesRef = useRef(new Map<string, RateSample>());
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const addCard = useCallback((card: TransferCard) => {
    setTransfers((prev) => [...prev, card]);
  }, []);

  const scheduleTimer = useCallback((id: string, ms: number, fn: () => void) => {
    const existing = timersRef.current.get(id);
    if (existing) clearTimeout(existing);
    timersRef.current.set(
      id,
      setTimeout(() => {
        timersRef.current.delete(id);
        fn();
      }, ms),
    );
  }, []);

  const clearTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  /** Single writer for card updates; terminal states win over later patches. */
  const patch = useCallback((id: string, partial: Partial<TransferCard>) => {
    setTransfers((prev) =>
      prev.map((t) => (t.id === id && !isTerminalStatus(t.status) ? { ...t, ...partial } : t)),
    );
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      setTransfers((prev) => prev.filter((t) => t.id !== id));
    },
    [clearTimer],
  );

  const cleanupTransfer = useCallback(
    (id: string) => {
      linksRef.current.get(id)?.close();
      linksRef.current.delete(id);
      // Batch: close every derived per-file link and drop the folder authorization.
      if (sendBatchesRef.current.has(id) || recvBatchesRef.current.has(id)) {
        const prefix = `${id}:`;
        for (const [linkId, link] of [...linksRef.current]) {
          if (linkId.startsWith(prefix)) {
            link.close();
            linksRef.current.delete(linkId);
          }
        }
        sendBatchesRef.current.delete(id);
        if (recvBatchesRef.current.delete(id)) {
          void window.chickadee?.fileTransfer?.releaseBatch(id).catch(() => undefined);
        }
      }
      filesRef.current.delete(id);
      peerSessionRef.current.delete(id);
      ratesRef.current.delete(id);
      clearTimer(id);
    },
    [clearTimer],
  );

  /** Move a card to a terminal status, clean up, and arm its auto-dismiss. */
  const settleCard = useCallback(
    (id: string, status: TransferStatus, extra?: Partial<TransferCard>) => {
      const card = transfersRef.current.find((t) => t.id === id);
      if (card && isTerminalStatus(card.status)) return; // already settled
      cleanupTransfer(id);
      patch(id, { ...extra, status });
      onSettledRef.current?.(status);
      const delay = dismissDelayMs(status, card?.direction ?? 'send');
      if (delay > 0) scheduleTimer(id, delay, () => dismiss(id));
    },
    [cleanupTransfer, patch, scheduleTimer, dismiss],
  );

  /** Best-effort file-cancel over signaling (pre-channel phases + backup). */
  const sendCancelSignal = useCallback(
    (id: string, reason?: string) => {
      const to = peerSessionRef.current.get(id);
      if (to) send({ type: 'file-cancel', to, transferId: id, ...(reason ? { reason } : {}) });
    },
    [send],
  );

  /** Progress callback shared by all transfers: rate EMA + status flip. `bytes` is cumulative. */
  const handleProgress = useCallback(
    (id: string, totalSize: number, bytes: number, extra?: Partial<TransferCard>) => {
      const sample = updateRate(ratesRef.current.get(id) ?? null, bytes, Date.now());
      ratesRef.current.set(id, sample);
      patch(id, {
        ...extra,
        bytesDone: bytes,
        rateBps: sample.rateBps,
        status: bytes >= totalSize ? 'finishing' : 'transferring',
      });
    },
    [patch],
  );

  const linkCallbacks = useCallback(
    (id: string, size: number, extraOnDone?: Partial<TransferCard>) => ({
      onProgress: (bytes: number) => handleProgress(id, size, bytes),
      onDone: () => settleCard(id, 'done', { bytesDone: size, ...extraOnDone }),
      onError: (reason: string) => {
        sendCancelSignal(id, reason);
        settleCard(id, 'error', { error: reason });
      },
      onPeerCancel: () => settleCard(id, 'cancelled'),
    }),
    [handleProgress, settleCard, sendCancelSignal],
  );

  const destroyAll = useCallback(() => {
    // Reads the live maps, never a snapshot closed over at mount.
    for (const link of linksRef.current.values()) link.close();
    linksRef.current.clear();
    for (const timer of timersRef.current.values()) clearTimeout(timer);
    timersRef.current.clear();
  }, []);

  return {
    transfers,
    transfersRef,
    linksRef,
    filesRef,
    sendBatchesRef,
    recvBatchesRef,
    peerSessionRef,
    addCard,
    scheduleTimer,
    clearTimer,
    patch,
    dismiss,
    settleCard,
    sendCancelSignal,
    handleProgress,
    linkCallbacks,
    destroyAll,
  };
}
