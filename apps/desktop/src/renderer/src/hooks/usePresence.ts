import { sameFields } from '../lib/moduleStore';
import { cantConnect, readPresence, subscribePresence, type CantConnect } from '../lib/presence';
import type { SignalingState } from './useSignaling';
import { useSlice } from './useSlice';

/**
 * One slice of presence. Its reader re-renders only when the slice changes by
 * `isEqual`, so a speaking edge reaches only what shows speaking.
 */
export function usePresence<T>(
  select: (state: SignalingState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  return useSlice(subscribePresence, readPresence, select, isEqual);
}

export const useCantConnect = (): CantConnect | null => usePresence(cantConnect, sameFields);
