import { useSyncExternalStore } from 'react';
import { readSetting } from './settings';

/**
 * Whether we are muted: the one copy of the mute intent, readable outside React so
 * nothing acting on it can disagree with what the control bar shows.
 * `hooks/useVoiceGate.ts` is the only writer. Seeded from the `startMuted`
 * preference, a default, never a remembered live state.
 */
let muted = readSetting('startMuted');
const listeners = new Set<() => void>();

export function readMuted(): boolean {
  return muted;
}

export function subscribeMuted(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A component shared with peers passes `isSelf` false for theirs, so our own mute never re-renders it. */
export function useMuted(isSelf = true): boolean {
  return useSyncExternalStore(subscribeMuted, () => isSelf && readMuted());
}

export function writeMuted(next: boolean): void {
  if (next === muted) return;
  muted = next;
  for (const listener of listeners) listener();
}

/** Module state outlives a test, so a test that touches it starts from the preference again. */
export function resetMuted(): void {
  writeMuted(readSetting('startMuted'));
}
