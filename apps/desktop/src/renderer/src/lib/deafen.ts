import { useSyncExternalStore } from 'react';
import { createModuleStore } from './moduleStore';
import { readSetting } from './settings';

/**
 * Whether we are deafened: the one copy, readable outside React, so nothing acting on
 * it can disagree with what the control bar shows. `lib/voiceGate.ts` is the only
 * writer. Seeded from the `startDeafened` preference, a default, never a remembered
 * live state.
 */
const deafened = createModuleStore(readSetting('startDeafened'));

export const readDeafened = deafened.read;

export const subscribeDeafened = deafened.subscribe;

export function useDeafened(): boolean {
  return useSyncExternalStore(subscribeDeafened, readDeafened);
}

export const writeDeafened = deafened.write;

/** Module state outlives a test, so a test that touches it starts from the preference again. */
export function resetDeafened(): void {
  writeDeafened(readSetting('startDeafened'));
}
