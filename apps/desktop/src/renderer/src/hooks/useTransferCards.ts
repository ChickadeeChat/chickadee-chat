import { useCallback, useRef, useState, type RefObject } from 'react';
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

/**
 * What a card's owner wires in when it creates one. Every flow ends its own
 * work in `settled`, since every way a card ends passes through there.
 */
export interface TransferHooks {
  /** After the card reached a terminal status, whatever reached it: link, peer or a local cancel. */
  settled?: (status: TransferStatus) => void;
  /** The card left the tray. */
  dismissed?: () => void;
}

export interface TransferCardStore {
  transfers: TransferCard[];
  /** Read inside the once-attached subscribe handler and async flows. */
  transfersRef: RefObject<TransferCard[]>;
  addCard: (card: TransferCard) => void;
  track: (id: string, hooks: TransferHooks) => void;
  scheduleTimer: (id: string, ms: number, fn: () => void) => void;
  clearTimer: (id: string) => void;
  patch: (id: string, partial: Partial<TransferCard>) => void;
  /** Brings a settled card back to life (Retry), which `patch` refuses to do. */
  revive: (id: string, partial: Partial<TransferCard>) => void;
  dismiss: (id: string) => void;
  settleCard: (id: string, status: TransferStatus, extra?: Partial<TransferCard>) => void;
  handleProgress: (id: string, totalSize: number, bytes: number, extra?: Partial<TransferCard>) => void;
  /** Cancels every armed timer (unmount). */
  clearTimers: () => void;
}

export interface TransferCardStoreArgs {
  onSettled?: (status: TransferStatus) => void;
}

/**
 * The transfer tray's cards and the imperative bookkeeping that rides alongside
 * them: each card's hooks, rate samples and timers. Every flow shares the cards
 * (pushes both ways, shared-folder pulls and serves), since a card is a card
 * whichever way the bytes flow; the links live in each family's pull.
 *
 * Imperative objects stay in refs, mirroring usePeerMesh.
 */
export function useTransferCards(args: TransferCardStoreArgs): TransferCardStore {
  const onSettledRef = useRef(args.onSettled);
  onSettledRef.current = args.onSettled;

  const [transfers, setTransfers] = useState<TransferCard[]>([]);
  // The live list: every change lands here before React renders it, so a second
  // settle in the same tick sees the first.
  const transfersRef = useRef(transfers);
  const commit = useCallback((update: (list: TransferCard[]) => TransferCard[]) => {
    transfersRef.current = update(transfersRef.current);
    setTransfers(transfersRef.current);
  }, []);

  // Kept until the card is dismissed, not just settled: `dismissed` fires then.
  const hooksRef = useRef(new Map<string, TransferHooks>());
  const ratesRef = useRef(new Map<string, RateSample>());
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const addCard = useCallback(
    (card: TransferCard) => {
      commit((prev) => [...prev, card]);
    },
    [commit],
  );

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
  const patch = useCallback(
    (id: string, partial: Partial<TransferCard>) => {
      commit((prev) => prev.map((t) => (t.id === id && !isTerminalStatus(t.status) ? { ...t, ...partial } : t)));
    },
    [commit],
  );

  const revive = useCallback(
    (id: string, partial: Partial<TransferCard>) => {
      clearTimer(id);
      commit((list) => list.map((t) => (t.id === id ? { ...t, ...partial } : t)));
    },
    [clearTimer, commit],
  );

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      commit((prev) => prev.filter((t) => t.id !== id));
      const hooks = hooksRef.current.get(id);
      hooksRef.current.delete(id);
      hooks?.dismissed?.();
    },
    [clearTimer, commit],
  );

  /** Move a card to a terminal status, clean up, and arm its auto-dismiss. */
  const settleCard = useCallback(
    (id: string, status: TransferStatus, extra?: Partial<TransferCard>) => {
      const card = transfersRef.current.find((t) => t.id === id);
      if (card && isTerminalStatus(card.status)) return; // already settled
      ratesRef.current.delete(id);
      clearTimer(id);
      patch(id, { ...extra, status });
      onSettledRef.current?.(status);
      hooksRef.current.get(id)?.settled?.(status);
      const delay = extra?.canRetry ? 0 : dismissDelayMs(status, card?.direction ?? 'send');
      if (delay > 0) scheduleTimer(id, delay, () => dismiss(id));
    },
    [clearTimer, patch, scheduleTimer, dismiss],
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

  const clearTimers = useCallback(() => {
    // Reads the live map, never a snapshot closed over at mount.
    for (const timer of timersRef.current.values()) clearTimeout(timer);
    timersRef.current.clear();
  }, []);

  return {
    transfers,
    transfersRef,
    addCard,
    track,
    scheduleTimer,
    clearTimer,
    patch,
    revive,
    dismiss,
    settleCard,
    handleProgress,
    clearTimers,
  };
}
