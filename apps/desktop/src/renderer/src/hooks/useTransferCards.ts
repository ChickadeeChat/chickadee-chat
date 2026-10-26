import { useRef, useState, type RefObject } from 'react';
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

/** What a flow holds for the card it opened: every change it makes goes through here. */
export interface TransferCardHandle {
  /** Cumulative bytes of the card's size: the rate and the transferring/finishing flip follow. */
  progress: (bytes: number) => void;
  /** Changes nothing once the card has settled. */
  patch: (partial: Partial<TransferCard>) => void;
  settle: (status: TransferStatus, extra?: Partial<TransferCard>) => void;
  /** Brings a settled card back to life (Retry), which `patch` refuses to do. */
  revive: (partial: Partial<TransferCard>) => void;
  /** One timer per card; a settle clears it. */
  timer: (ms: number, fn: () => void) => void;
  clearTimer: () => void;
}

export interface TransferCardStore {
  /** useSyncExternalStore pair: the tray subscribes, so a progress patch renders it and not the hook's owner. */
  subscribe: (listener: () => void) => () => void;
  /** Replaced on every change, so a stable snapshot between them. */
  read: () => TransferCard[];
  /** Adds a card under an id no card in the tray holds (check `has` for an id someone else chose). */
  open: (card: TransferCard, hooks?: TransferHooks) => TransferCardHandle;
  has: (id: string) => boolean;
  /** Settles a card by id, for whoever holds no handle: the tray's cancel, a revoked serve. */
  settle: (id: string, status: TransferStatus, extra?: Partial<TransferCard>) => void;
  dismiss: (id: string) => void;
  /** Cancels every armed timer (unmount). */
  clearTimers: () => void;
}

export type TransferList = Pick<TransferCardStore, 'subscribe' | 'read'>;

export interface TransferCardStoreArgs {
  onSettled?: (status: TransferStatus) => void;
}

/**
 * The transfer tray's cards and the imperative bookkeeping that rides alongside
 * them: each card's hooks, rate samples and timers. Every flow shares the cards
 * (pushes both ways, shared-folder pulls and serves), since a card is a card
 * whichever way the bytes flow; the links live in each family's pull.
 */
export function useTransferCards(args: TransferCardStoreArgs): TransferCardStore {
  const onSettledRef = useRef(args.onSettled);
  onSettledRef.current = args.onSettled;
  const [store] = useState(() => createTransferCards(onSettledRef));
  return store;
}

function createTransferCards(onSettledRef: RefObject<TransferCardStoreArgs['onSettled']>): TransferCardStore {
  // The live list: every change lands here before a subscriber renders it, so a
  // second settle in the same tick sees the first.
  let live: TransferCard[] = [];
  const listeners = new Set<() => void>();
  // Kept until the card is dismissed, not just settled: `dismissed` fires then.
  const hooks = new Map<string, TransferHooks>();
  const rates = new Map<string, RateSample>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const commit = (update: (list: TransferCard[]) => TransferCard[]): void => {
    live = update(live);
    for (const l of listeners) l();
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const has = (id: string): boolean => live.some((t) => t.id === id);

  const clearTimer = (id: string): void => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };

  const timer = (id: string, ms: number, fn: () => void): void => {
    clearTimer(id);
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms),
    );
  };

  const patch = (id: string, partial: Partial<TransferCard>): void =>
    commit((prev) => prev.map((t) => (t.id === id && !isTerminalStatus(t.status) ? { ...t, ...partial } : t)));

  const dismiss = (id: string): void => {
    clearTimer(id);
    commit((prev) => prev.filter((t) => t.id !== id));
    const cardHooks = hooks.get(id);
    hooks.delete(id);
    cardHooks?.dismissed?.();
  };

  /** Move a card to a terminal status, clean up, and arm its auto-dismiss. */
  const settle = (id: string, status: TransferStatus, extra?: Partial<TransferCard>): void => {
    const card = live.find((t) => t.id === id);
    if (!card || isTerminalStatus(card.status)) return;
    rates.delete(id);
    clearTimer(id);
    patch(id, { ...extra, status });
    onSettledRef.current?.(status);
    hooks.get(id)?.settled?.(status);
    const delay = extra?.canRetry ? 0 : dismissDelayMs(status, card.direction);
    if (delay > 0) timer(id, delay, () => dismiss(id));
  };

  const open = (card: TransferCard, cardHooks?: TransferHooks): TransferCardHandle => {
    const { id, size } = card;
    commit((prev) => [...prev, card]);
    if (cardHooks) hooks.set(id, cardHooks);
    return {
      progress: (bytes) => {
        const sample = updateRate(rates.get(id) ?? null, bytes, Date.now());
        rates.set(id, sample);
        patch(id, { bytesDone: bytes, rateBps: sample.rateBps, status: bytes >= size ? 'finishing' : 'transferring' });
      },
      patch: (partial) => patch(id, partial),
      settle: (status, extra) => settle(id, status, extra),
      revive: (partial) => {
        clearTimer(id);
        commit((list) => list.map((t) => (t.id === id ? { ...t, ...partial } : t)));
      },
      timer: (ms, fn) => timer(id, ms, fn),
      clearTimer: () => clearTimer(id),
    };
  };

  const clearTimers = (): void => {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
  };

  return { subscribe, read: () => live, open, has, settle, dismiss, clearTimers };
}
