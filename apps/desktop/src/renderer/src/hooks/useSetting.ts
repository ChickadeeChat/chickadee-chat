import { useCallback, useSyncExternalStore } from 'react';
import type { PersistedSettings } from '@chickadee/shared';
import { readSetting, subscribeSetting, writeSetting } from '../lib/settings';

/**
 * One persisted setting, by key. Subscribing per key means a write only
 * re-renders the components reading THAT key — the store is module-level and
 * shared, so a settings change never re-renders the shell or the video grid the
 * way lifting all of them into App did.
 */
export function useSetting<K extends keyof PersistedSettings>(
  key: K,
): [PersistedSettings[K], (value: PersistedSettings[K]) => void] {
  const value = useSyncExternalStore(
    useCallback((notify: () => void) => subscribeSetting(key, notify), [key]),
    useCallback(() => readSetting(key), [key]),
  );
  const set = useCallback((next: PersistedSettings[K]) => writeSetting(key, next), [key]);
  return [value, set];
}
