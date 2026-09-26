import { useSyncExternalStore } from 'react';
import { readTransmitting, subscribeTransmitting } from '../lib/transmit';

/**
 * Whether we transmit, for render. A component shared with peers passes
 * `isSelf` false for theirs and reads a constant, so our own speaking edge
 * never re-renders it.
 */
export function useTransmitting(isSelf = true): boolean {
  return useSyncExternalStore(subscribeTransmitting, () => isSelf && readTransmitting());
}
