import { useSyncExternalStore } from 'react';
import { createModuleStore } from './moduleStore';

/** Whether a global binding has no keyboard hook in main, so it fires only while Chickadee is focused: each `set-keybinds` answer. */
const blocked = createModuleStore(false);

export const writeKeyHookBlocked = blocked.write;

export function useKeyHookBlocked(): boolean {
  return useSyncExternalStore(blocked.subscribe, blocked.read);
}
