import { useRef, useSyncExternalStore } from 'react';

interface Selection<S, T> {
  state: S;
  select: (state: S) => T;
  value: T;
}

/** One slice of an external store: its reader re-renders only when the slice changes by `isEqual`. */
export function useSlice<S, T>(
  subscribe: (listener: () => void) => () => void,
  read: () => S,
  select: (state: S) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const last = useRef<Selection<S, T> | null>(null);
  // Hands back the previous value while it still equals the new one: a selector
  // that builds a fresh array would otherwise re-render its reader on every write.
  const getSnapshot = (): T => {
    const state = read();
    const prev = last.current;
    if (prev && prev.state === state && prev.select === select) return prev.value;
    const next = select(state);
    const value = prev && isEqual(prev.value, next) ? prev.value : next;
    last.current = { state, select, value };
    return value;
  };
  return useSyncExternalStore(subscribe, getSnapshot);
}
