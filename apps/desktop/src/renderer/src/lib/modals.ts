import { useSyncExternalStore } from 'react';
import type { AboutTabId } from '../components/AboutModal';
import type { TabId } from '../components/settings/types';
import type { SpaceTabId } from '../components/spaceSettings/types';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';

export type OpenModal =
  | { kind: 'settings'; tab: TabId; section?: string; row?: string }
  | { kind: 'about'; tab: AboutTabId; section?: string }
  | { kind: 'spaceSettings'; spaceId: string; tab?: SpaceTabId }
  | { kind: 'roomSettings'; roomId: string }
  | { kind: 'createRoom' }
  | { kind: 'report' }
  | { kind: 'spaceSetup'; action: 'create' | 'join'; code?: string }
  | { kind: 'screenPicker' };

/** One modal at a time: opening one replaces whatever is open. */
let open: OpenModal | null = null;
const listeners = new Set<() => void>();

export function readOpenModal(): OpenModal | null {
  return open;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write(next: OpenModal | null): void {
  open = next;
  for (const listener of listeners) listener();
}

export function openModal(modal: OpenModal): void {
  write(modal);
}

export function closeModal(): void {
  if (open) write(null);
}

export function useOpenModal(): OpenModal | null {
  return useSyncExternalStore(subscribe, readOpenModal);
}

// A screen share needs a room, so the picker goes with it; a direct room-to-room switch keeps it.
subscribeCurrentRoom(() => {
  if (readCurrentRoom() === null && open?.kind === 'screenPicker') closeModal();
});

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetModals(): void {
  closeModal();
}
