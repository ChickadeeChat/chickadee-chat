import { useRef, useSyncExternalStore } from 'react';
import { cantConnect, readPresence, sameFields, subscribePresence, type CantConnect } from '../lib/presence';
import type { SignalingState } from './useSignaling';

interface Selection<T> {
  state: SignalingState;
  select: (state: SignalingState) => T;
  value: T;
}

/**
 * One slice of presence. Its reader re-renders only when the slice changes by
 * `isEqual`, so a speaking edge reaches only what shows speaking.
 */
export function usePresence<T>(
  select: (state: SignalingState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const last = useRef<Selection<T> | null>(null);
  // Hands back the previous value while it still equals the new one: a selector
  // that builds a fresh array would otherwise re-render its reader on every write.
  const getSnapshot = (): T => {
    const state = readPresence();
    const prev = last.current;
    if (prev && prev.state === state && prev.select === select) return prev.value;
    const next = select(state);
    const value = prev && isEqual(prev.value, next) ? prev.value : next;
    last.current = { state, select, value };
    return value;
  };
  return useSyncExternalStore(subscribePresence, getSnapshot);
}

export const useCantConnect = (): CantConnect | null => usePresence(cantConnect, sameFields);
