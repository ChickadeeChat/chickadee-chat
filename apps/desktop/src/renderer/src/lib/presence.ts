import { INITIAL } from '../hooks/presenceReducer';
import type { SignalingState } from '../hooks/useSignaling';

/**
 * Presence: what this client last heard from the server about everyone else.
 * useSignaling is the only writer. Render code reads a slice through
 * `usePresence`; handlers and timers read the latest through `readPresence`.
 */
let state: SignalingState = INITIAL;
const listeners = new Set<() => void>();

/** The same object until the next write, so it can be a useSyncExternalStore snapshot. */
export function readPresence(): SignalingState {
  return state;
}

export function subscribePresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function writePresence(next: SignalingState | ((prev: SignalingState) => SignalingState)): void {
  const value = typeof next === 'function' ? next(state) : next;
  if (value === state) return;
  state = value;
  for (const listener of listeners) listener();
}

/** Module state outlives a test, so a test that touches presence starts from here. */
export function resetPresence(): void {
  writePresence(INITIAL);
}
