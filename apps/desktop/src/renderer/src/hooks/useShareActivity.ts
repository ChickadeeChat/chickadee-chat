import { useSyncExternalStore } from 'react';
import { createModuleStore } from '../lib/moduleStore';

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
const entries = createModuleStore<ShareActivity[]>([]);

export function recordShareActivity(entry: ShareActivity): void {
  entries.write([entry, ...entries.read()].slice(0, MAX_ENTRIES));
}

export function useShareActivity(): ShareActivity[] {
  return useSyncExternalStore(entries.subscribe, entries.read);
}
