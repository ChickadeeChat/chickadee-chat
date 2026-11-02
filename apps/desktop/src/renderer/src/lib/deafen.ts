import { useSyncExternalStore } from 'react';
import { readSetting } from './settings';

/**
 * Whether we are deafened: the one copy, readable outside React, so nothing acting on
 * it can disagree with what the control bar shows. `hooks/useVoiceGate.ts` is the only
 * writer. Seeded from the `startDeafened` preference, a default, never a remembered
 * live state.
 */
let deafened = readSetting('startDeafened');
const listeners = new Set<() => void>();

export function readDeafened(): boolean {
  return deafened;
}

export function subscribeDeafened(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDeafened(): boolean {
  return useSyncExternalStore(subscribeDeafened, readDeafened);
}

export function writeDeafened(next: boolean): void {
  if (next === deafened) return;
  deafened = next;
  for (const listener of listeners) listener();
}

/** Module state outlives a test, so a test that touches it starts from the preference again. */
export function resetDeafened(): void {
  writeDeafened(readSetting('startDeafened'));
}
