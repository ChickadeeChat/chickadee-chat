import type { Room } from '@chickadee/shared';
import { broadcastSpace, rememberBanner, rememberUiAccent, roomChat, rooms, send, serverInfo, spaceOwners, ownerChainOf, recordOwner, spaceRoomsRev, spaces, writeRoomList, writeSpaceName, writeSpaceNote, type Connection } from '../state';
import { evaluateRoomsUpdate } from '../logic';
import { logTag } from '../logTag';
import { handleJoinRoom } from './room';

/** A backup host takes no unsigned whole-value write: the primary's copy would overwrite it, silently, on the group's return. */
const onBackup = (spaceId: string): boolean => serverInfo.backup(spaceId);

/**
 * Always keyed on the CONNECTION's space: the wire `spaceId` is ignored, so a
 * client can never rewrite another space's rooms. On deny, or for a list built on
 * an older revision (whose whole-list write would undo what changed since, a room
 * just created included), the sender ALONE is resynced with the authoritative list
 * so their optimistic local update reverts; everyone else never sees the attempt.
 *
 * A deleted room's live session is emptied, or whoever is inside stays in a room
 * nobody's list shows. The sender is skipped: its own client leaves by itself.
 */
export function handleUpdateRooms(conn: Connection, roomsList: Room[], builtOn: number): void {
  const spaceId = conn.space;
  const current = spaces.get(spaceId) ?? [];
  const currentRev = spaceRoomsRev.get(spaceId) ?? 0;
  const isOwner = spaceOwners.get(spaceId) === conn.peer.userId;
  const decision = builtOn === currentRev && !onBackup(spaceId) ? evaluateRoomsUpdate(current, roomsList, isOwner, conn.peer.userId) : null;
  if (!decision?.ok) {
    send(conn.socket, { type: 'rooms-updated', spaceId, rooms: current, rev: currentRev });
    return;
  }
  const rev = writeRoomList(spaceId, decision.rooms);
  // A chat-off room buffers nothing new, so dropping every one's catch-up only ever drops the lines from before the switch.
  for (const room of decision.rooms) if (room.featuresOff?.includes('chat')) roomChat.delete(`${spaceId}:${room.id}`);
  broadcastSpace(spaceId, { type: 'rooms-updated', spaceId, rooms: decision.rooms, rev });
  console.log(`[rooms-update] space ${logTag(spaceId)} rooms updated by ${logTag(conn.peer.userId)}; broadcasted to members`);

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
export function handleRenameSpace(conn: Connection, box: string): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId || onBackup(spaceId)) return;
  writeSpaceName(spaceId, box);
  broadcastSpace(spaceId, { type: 'space-renamed', spaceId, box }, conn);
  console.log(`[space-rename] space ${logTag(spaceId)} renamed by ${logTag(conn.peer.userId)}`);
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
  if (!spaceOwners.has(spaceId) && !onBackup(spaceId)) {
    recordOwner(spaceId, conn.peer.userId, []);
  }
  broadcastSpace(spaceId, { type: 'owner-state', spaceId, ownerId: spaceOwners.get(spaceId)!, ...ownerChainOf(spaceId) });
}

/** Owner-gated, silent no-op on deny: a deterrent, not a security boundary. */
export function handleSetBanner(conn: Connection, box: string | null): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId || onBackup(spaceId)) return;
  rememberBanner(spaceId, { box, setBy: conn.peer.userId });
  broadcastSpace(spaceId, { type: 'banner-state', spaceId, box, updatedBy: conn.peer.userId });
}

/** Owner-gated, silent no-op on deny. */
export function handleSetSpaceNote(conn: Connection, box: string | null): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId || onBackup(spaceId)) return;
  writeSpaceNote(spaceId, box);
  broadcastSpace(spaceId, { type: 'space-note-state', spaceId, box, updatedBy: conn.peer.userId });
}

/** Owner-gated, silent no-op on deny. */
export function handleSetSpaceUiAccent(conn: Connection, box: string | null): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId || onBackup(spaceId)) return;
  rememberUiAccent(spaceId, box);
  broadcastSpace(spaceId, { type: 'space-ui-accent-state', spaceId, box, updatedBy: conn.peer.userId });
}
