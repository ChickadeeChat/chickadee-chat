import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { PersistedSettings } from '@chickadee/shared';
import { readSetting, subscribeSetting, writeSetting } from '../lib/settings';

interface Selection<V, T> {
  value: V;
  select: (value: V) => T;
  selected: T;
}

/**
 * One persisted setting, by key. Subscribing per key means a write only
 * re-renders the components reading THAT key — the store is module-level and
 * shared, so a settings change never re-renders the shell or the video grid the
 * way lifting all of them into App did. With `select`, the reader re-renders
 * only when the selected slice changes by `isEqual`.
 */
export function useSetting<K extends keyof PersistedSettings>(
  key: K,
): [PersistedSettings[K], (value: PersistedSettings[K]) => void];
export function useSetting<K extends keyof PersistedSettings, T>(
  key: K,
  select: (value: PersistedSettings[K]) => T,
  isEqual?: (a: T, b: T) => boolean,
): [T, (value: PersistedSettings[K]) => void];
export function useSetting<K extends keyof PersistedSettings, T>(
  key: K,
  select?: (value: PersistedSettings[K]) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): [PersistedSettings[K] | T, (value: PersistedSettings[K]) => void] {
  const last = useRef<Selection<PersistedSettings[K], T> | null>(null);
  const getSnapshot = (): PersistedSettings[K] | T => {
    const value = readSetting(key);
    if (!select) return value;
    const prev = last.current;
    if (prev && prev.value === value && prev.select === select) return prev.selected;
    const next = select(value);
    const selected = prev && isEqual(prev.selected, next) ? prev.selected : next;
    last.current = { value, select, selected };
    return selected;
  };
  const selected = useSyncExternalStore(
    useCallback((notify: () => void) => subscribeSetting(key, notify), [key]),
    getSnapshot,
  );
  const set = useCallback((next: PersistedSettings[K]) => writeSetting(key, next), [key]);
  return [selected, set];
}
