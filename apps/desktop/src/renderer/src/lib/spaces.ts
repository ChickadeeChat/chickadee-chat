import type { SpaceSwitch } from '@chickadee/shared';
import { leaveRoom } from './currentRoom';
import { emit } from './outbox';
import { readPresence } from './presence';
import { readSetting, writeSetting } from './settings';
import { moveById } from './spaceOps';
import { sealSpaceRecord } from './spaceCipher';
import { patchSpace, readSpace } from './spaceRecord';
import { decideSpaceEdit, ownerSend, type SpaceEdit } from './spaceSync';

/** Connected, and to this Space: an owner command acts on the Space of the connection that sends it. */
export function isSpaceLive(spaceId: string): boolean {
  return readPresence().status === 'connected' && readSetting('activeSpaceId') === spaceId;
}

/** Saves an edit to a Space's record; `decideSpaceEdit` says what reaches the server, and when: here, once sealed. */
export function editSpace(spaceId: string, edit: SpaceEdit): void {
  const space = readSpace(spaceId);
  if (!space) return;
  const { patch, send } = decideSpaceEdit(space, edit, isSpaceLive(spaceId));
  patchSpace(spaceId, patch);
  if (send.length === 0) return;
  void sealSpaceRecord(spaceId).then(() => {
    const sealed = readSpace(spaceId);
    if (!sealed || !isSpaceLive(spaceId)) return;
    for (const field of send) {
      const message = ownerSend(sealed, field);
      if (message) emit(message);
    }
  });
}

export function claimOwnership(spaceId: string): void {
  if (isSpaceLive(spaceId)) emit({ type: 'claim-ownership' });
}

// Removal is local-only either way (the server is in-memory and other
// members' persisted lists resurrect the Space): confirmation happens
// in Space Settings or the Space menu before this is ever called.
//
// Leaving the active Space lands in the no-Space state even when others
// remain: joining opens a socket and rebuilds the mesh, so it stays something
// the user does deliberately from the space menu, never a side effect of
// leaving somewhere else.
export function deleteSpace(spaceId: string): void {
  const token = readSpace(spaceId)?.identityToken;
  if (token) {
    writeSetting('removedSpaceIdentityTokens', { ...readSetting('removedSpaceIdentityTokens'), [spaceId]: token });
  }
  writeSetting('spaces', readSetting('spaces').filter((s) => s.id !== spaceId));
  // A Space added back later must not come back already sharing a folder.
  const { [spaceId]: sharedHere, ...sharedElsewhere } = readSetting('sharedFolderSpaces');
  if (sharedHere) writeSetting('sharedFolderSpaces', sharedElsewhere);

  if (spaceId === readSetting('activeSpaceId')) switchSpace(null);
}

/**
 * `null` is the no-Space state (Disconnect): connected nowhere, the Space kept, the sidebar showing SpaceHome.
 * `keepRoom` lands the next Space's join in the current room, as a move does, and sends nothing on the old socket.
 */
export function switchSpace(spaceId: string | null, { keepRoom = false } = {}): void {
  if (!keepRoom) leaveRoom();
  writeSetting('activeSpaceId', spaceId);
}

/** Local only: the stored order is this client's own, so it reaches no server or peer. */
export function reorderSpace(id: string, beforeId: string | null): void {
  writeSetting('spaces', moveById(readSetting('spaces'), id, beforeId));
}

export function setSpaceSwitch(name: SpaceSwitch, on: boolean): void {
  emit({ type: 'set-space-switch', name, on });
}

export function transferOwnership(toUserId: string): void {
  emit({ type: 'transfer-ownership', toUserId });
}

export function unbanUser(userId: string): void {
  emit({ type: 'unban-user', userId });
}

export function saveSpaceFallbacks(urls: string[]): void {
  emit({ type: 'set-space-fallbacks', urls });
}
