import { useSyncExternalStore } from 'react';

/** One download someone made from this client's shared folder. */
export interface ShareActivity {
  id: string;
  at: number;
  userId: string;
  who: string;
  /** The first file, or the only one. */
  what: string;
  files: number;
  bytes: number;
  outcome: 'done' | 'cancelled' | 'error';
}

const MAX_ENTRIES = 50;

// Memory only, by design: a log of who took what is for the session it happened in.
let entries: ShareActivity[] = [];
const listeners = new Set<() => void>();

export function recordShareActivity(entry: ShareActivity): void {
  entries = [entry, ...entries].slice(0, MAX_ENTRIES);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useShareActivity(): ShareActivity[] {
  return useSyncExternalStore(subscribe, () => entries);
}
