import { useCallback, useRef, useState, type RefObject } from 'react';
import type { NonMirrorMessage, PeerId } from '@chickadee/shared';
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
  /** An error the user can retry; such a card stays until dismissed. */
  canRetry?: boolean;
  /** Files the sender no longer had (changed or gone since they were listed). */
  skipped?: number;
  /** Batch only: 0-based index of the active file. */
  fileIndex?: number;
  /** Batch only: number of files (absent = single-file transfer). */
  fileCount?: number;
}

/** An offer's files, held until the receiver answers (a single file is a batch of one). */
export interface OutgoingFiles {
  files: File[];
  total: number;
  to: PeerId;
}

/**
 * What a card's owner wires in when it creates one. Every family cancels on
 * its own wire (file-* or shared-folder-fetch-*), so the store asks rather than knows.
 */
export interface TransferHooks {
  /**
   * Best-effort cancel over signaling (pre-channel phases, and a backup to the
   * channel's own). A pull's card has none: `settled` ends its request, over
   * both at once, however the card ended.
   */
  cancel?: (reason?: string) => void;
  /** After the card reached a terminal status, whatever reached it: link, peer or a local cancel. */
  settled?: (status: TransferStatus) => void;
  /** The card left the tray. */
  dismissed?: () => void;
}

/** The push family's wire cancel. */
export function fileCancel(send: (message: NonMirrorMessage) => void, to: PeerId, transferId: string): TransferHooks['cancel'] {
  return (reason) => send({ type: 'file-cancel', to, transferId, ...(reason ? { reason } : {}) });
}

export interface TransferCardStore {
  transfers: TransferCard[];
  /** Read inside the once-attached subscribe handler and async flows. */
  transfersRef: RefObject<TransferCard[]>;
  /** Live push links keyed by card id; a shared-folder link lives in that folder's pull. */
  linksRef: RefObject<Map<string, FileLink>>;
  outgoingRef: RefObject<Map<string, OutgoingFiles>>;
  /** Ids holding a batch-folder authorization in main, released on cleanup. */
  batchFoldersRef: RefObject<Set<string>>;
  addCard: (card: TransferCard) => void;
  track: (id: string, hooks: TransferHooks) => void;
  scheduleTimer: (id: string, ms: number, fn: () => void) => void;
  clearTimer: (id: string) => void;
  patch: (id: string, partial: Partial<TransferCard>) => void;
  /** Brings a settled card back to life (Retry), which `patch` refuses to do. */
  revive: (id: string, partial: Partial<TransferCard>) => void;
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
  onSettled?: (status: TransferStatus) => void;
}

/**
 * The transfer tray's cards and the imperative bookkeeping that rides alongside
 * them: pending offers, rate samples, auto-dismiss timers, and the pushes' live
 * links. Every flow shares the cards (pushes both ways, shared-folder pulls and
 * serves), since a card is a card whichever way the bytes flow.
 *
 * Imperative objects stay in refs, mirroring usePeerMesh.
 */
export function useTransferCards(args: TransferCardStoreArgs): TransferCardStore {
  const onSettledRef = useRef(args.onSettled);
  onSettledRef.current = args.onSettled;

  const [transfers, setTransfers] = useState<TransferCard[]>([]);
  const transfersRef = useRef(transfers);
  transfersRef.current = transfers;

  const linksRef = useRef(new Map<string, FileLink>());
  const outgoingRef = useRef(new Map<string, OutgoingFiles>());
  const batchFoldersRef = useRef(new Set<string>());
  // Kept until the card is dismissed, not just settled: `dismissed` fires then.
  const hooksRef = useRef(new Map<string, TransferHooks>());
  const ratesRef = useRef(new Map<string, RateSample>());
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const addCard = useCallback((card: TransferCard) => {
    setTransfers((prev) => [...prev, card]);
  }, []);

  const track = useCallback((id: string, hooks: TransferHooks) => {
    hooksRef.current.set(id, hooks);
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

  const revive = useCallback(
    (id: string, partial: Partial<TransferCard>) => {
      clearTimer(id);
      const revived = (list: TransferCard[]): TransferCard[] =>
        list.map((t) => (t.id === id ? { ...t, ...partial } : t));
      // The ref too, at once: the caller's next step may settle against it before a render.
      transfersRef.current = revived(transfersRef.current);
      setTransfers(revived);
    },
    [clearTimer],
  );

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      setTransfers((prev) => prev.filter((t) => t.id !== id));
      const hooks = hooksRef.current.get(id);
      hooksRef.current.delete(id);
      hooks?.dismissed?.();
    },
    [clearTimer],
  );

  const cleanupTransfer = useCallback(
    (id: string) => {
      linksRef.current.get(id)?.close();
      linksRef.current.delete(id);
      outgoingRef.current.delete(id);
      if (batchFoldersRef.current.delete(id)) {
        void window.chickadee?.fileTransfer?.releaseBatch(id).catch(() => undefined);
      }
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
      hooksRef.current.get(id)?.settled?.(status);
      const delay = extra?.canRetry ? 0 : dismissDelayMs(status, card?.direction ?? 'send');
      if (delay > 0) scheduleTimer(id, delay, () => dismiss(id));
    },
    [cleanupTransfer, patch, scheduleTimer, dismiss],
  );

  const sendCancelSignal = useCallback((id: string, reason?: string) => {
    hooksRef.current.get(id)?.cancel?.(reason);
  }, []);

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
    outgoingRef,
    batchFoldersRef,
    addCard,
    track,
    scheduleTimer,
    clearTimer,
    patch,
    revive,
    dismiss,
    settleCard,
    sendCancelSignal,
    handleProgress,
    linkCallbacks,
    destroyAll,
  };
}
