import { useSyncExternalStore } from 'react';
import type { AboutTabId } from '../components/AboutModal';
import type { TabId } from '../components/settings/types';
import type { SpaceTabId } from '../components/spaceSettings/types';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';
import { createModuleStore } from './moduleStore';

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
const open = createModuleStore<OpenModal | null>(null);

export const readOpenModal = open.read;

export function openModal(modal: OpenModal): void {
  open.write(modal);
}

export function closeModal(): void {
  open.write(null);
}

export function useOpenModal(): OpenModal | null {
  return useSyncExternalStore(open.subscribe, readOpenModal);
}

// A screen share needs a room, so the picker goes with it; a direct room-to-room switch keeps it.
subscribeCurrentRoom(() => {
  if (readCurrentRoom() === null && open.read()?.kind === 'screenPicker') closeModal();
});

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetModals(): void {
  closeModal();
}
