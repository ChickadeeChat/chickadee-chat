import { useSyncExternalStore } from 'react';
import { readPresence, subscribePresence } from './presence';
import { store } from './settings';

export interface UserMenuTarget {
  userId: string;
  name: string;
  x: number;
  y: number;
  flipY?: number;
}

/** The user menu's target, if open: the one copy, so any row, tile or stage opens it and the host renders it. */
let target: UserMenuTarget | null = null;
const listeners = new Set<() => void>();

export function readUserMenu(): UserMenuTarget | null {
  return target;
}

export function subscribeUserMenu(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUserMenu(): UserMenuTarget | null {
  return useSyncExternalStore(subscribeUserMenu, readUserMenu);
}

function write(next: UserMenuTarget | null): void {
  target = next;
  for (const listener of listeners) listener();
}

export function openUserMenu(userId: string, name: string, x: number, y: number, flipY?: number): void {
  // Everyone else is offered the local mutes, so self is the one target with nothing to offer.
  if (userId === store.getUserId() || readPresence().status !== 'connected') return;
  write({ userId, name, x, y, flipY });
}

export function closeUserMenu(): void {
  if (target) write(null);
}

// A Space switch passes through a dropped connection, and a hidden menu would come back in the next Space for someone not in it.
subscribePresence(() => {
  if (target && readPresence().status !== 'connected') closeUserMenu();
});

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetUserMenu(): void {
  target = null;
}
