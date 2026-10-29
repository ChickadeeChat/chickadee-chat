import type { Room } from '@chickadee/shared';
import { broadcastSpace, rememberBanner, rememberUiAccent, roomChat, rooms, send, spaceNames, spaceOwners, spaces, type Connection } from '../state';
import { evaluateRoomsUpdate } from '../logic';
import { handleJoinRoom } from './room';

/**
 * Always keyed on the CONNECTION's space: the wire `spaceId` is ignored, so a
 * client can never rewrite another space's rooms. On deny, the sender ALONE is
 * resynced with the authoritative list so their optimistic local update reverts;
 * everyone else never sees the attempt.
 *
 * A deleted room's live session is emptied, or whoever is inside stays in a room
 * nobody's list shows. The sender is skipped: its own client leaves by itself.
 */
export function handleUpdateRooms(conn: Connection, roomsList: Room[]): void {
  const spaceId = conn.space;
  const current = spaces.get(spaceId) ?? [];
  const isOwner = spaceOwners.get(spaceId) === conn.peer.userId;
  const decision = evaluateRoomsUpdate(current, roomsList, isOwner, conn.peer.userId);
  if (!decision.ok) {
    send(conn.socket, { type: 'rooms-updated', spaceId, rooms: current });
    return;
  }
  spaces.set(spaceId, decision.rooms);
  // A chat-off room buffers nothing new, so dropping every one's catch-up only ever drops the lines from before the switch.
  for (const room of decision.rooms) if (room.featuresOff?.includes('chat')) roomChat.delete(`${spaceId}:${room.id}`);
  broadcastSpace(spaceId, { type: 'rooms-updated', spaceId, rooms: decision.rooms });
  console.log(`[rooms-update] space "${spaceId}" rooms updated by ${conn.peer.displayName}; broadcasted to members`);

  for (const room of decision.removed) {
    for (const member of [...(rooms.get(`${spaceId}:${room}`)?.values() ?? [])]) {
      if (member === conn) continue;
      send(member.socket, { type: 'kicked', scope: 'room', room, reason: 'room-deleted' });
      handleJoinRoom(member, null);
    }
  }
}

/**
 * Owner-gated, silent no-op on deny. A rename keeps the Space id (invite code),
 * so it can't strand offline members or shared invite codes on a diverged copy;
 * only a move changes the id. An unowned space stays un-renamable until someone claims it.
 *
 * Stored before broadcasting: the broadcast reaches only the sockets open right
 * now, so the record is what lets `welcome` re-sync everyone else on their next
 * connect. Sticky like the owner and banner: a Space emptying overnight must
 * not revert its name.
 */
export function handleRenameSpace(conn: Connection, newSpaceName: string): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId) return;
  spaceNames.set(spaceId, newSpaceName);
  broadcastSpace(spaceId, { type: 'space-renamed', spaceId, newSpaceName }, conn);
  console.log(`[space-rename] space "${spaceId}" renamed to "${newSpaceName}"`);
}

/**
 * First-claim-wins, with no force/take-over: unlike the stage spotlight,
 * ownership isn't disputed once set (transfer is a separate owner-only command).
 * Always broadcasts the resulting authoritative ownerId to the whole Space
 * including the claimant, so a losing claim in a benign two-client race still
 * resolves everyone's UI to the truth.
 */
export function handleClaimOwnership(conn: Connection): void {
  const spaceId = conn.space;
  if (!spaceOwners.has(spaceId)) {
    spaceOwners.set(spaceId, conn.peer.userId);
  }
  broadcastSpace(spaceId, { type: 'owner-state', spaceId, ownerId: spaceOwners.get(spaceId)! });
}

/** Owner-gated, silent no-op on deny: a deterrent, not a security boundary. */
export function handleSetBanner(conn: Connection, bannerDataUrl: string | null): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId) return;
  rememberBanner(spaceId, { dataUrl: bannerDataUrl, setBy: conn.peer.userId });
  broadcastSpace(spaceId, { type: 'banner-state', spaceId, bannerDataUrl, updatedBy: conn.peer.userId });
}

/** Owner-gated, silent no-op on deny. */
export function handleSetSpaceUiAccent(conn: Connection, uiAccentColor: string | null): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId) return;
  rememberUiAccent(spaceId, uiAccentColor);
  broadcastSpace(spaceId, { type: 'space-ui-accent-state', spaceId, uiAccentColor, updatedBy: conn.peer.userId });
}
