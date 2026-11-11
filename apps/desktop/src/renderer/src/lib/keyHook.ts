import { useSyncExternalStore } from 'react';

/** Whether a global binding has no keyboard hook in main, so it fires only while Chickadee is focused: each `set-keybinds` answer. */
let blocked = false;
const listeners = new Set<() => void>();

export function writeKeyHookBlocked(next: boolean): void {
  if (next === blocked) return;
  blocked = next;
  for (const listener of listeners) listener();
}

export function useKeyHookBlocked(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => blocked,
  );
}
