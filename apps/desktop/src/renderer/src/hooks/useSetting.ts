import { useCallback } from 'react';
import type { PersistedSettings } from '@chickadee/shared';
import { readSetting, subscribeSetting, writeSetting } from '../lib/settings';
import { useSlice } from './useSlice';

const same = <V,>(v: V): V => v;

/**
 * One persisted setting, by key. Subscribing per key means a write only
 * re-renders the components reading THAT key: the store is module-level and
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
  const subscribe = useCallback((notify: () => void) => subscribeSetting(key, notify), [key]);
  const selected = useSlice<PersistedSettings[K], PersistedSettings[K] | T>(
    subscribe,
    () => readSetting(key),
    select ?? same,
    isEqual as (a: PersistedSettings[K] | T, b: PersistedSettings[K] | T) => boolean,
  );
  const set = useCallback((next: PersistedSettings[K]) => writeSetting(key, next), [key]);
  return [selected, set];
}
