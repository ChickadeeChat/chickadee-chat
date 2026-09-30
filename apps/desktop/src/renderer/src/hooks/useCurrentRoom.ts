import { useSyncExternalStore } from 'react';
import { readCurrentRoom, subscribeCurrentRoom } from '../lib/currentRoom';

/** The current room's id, for render. */
export function useCurrentRoom(): string | null {
  return useSyncExternalStore(subscribeCurrentRoom, readCurrentRoom);
}
