import { MAX_DISPLAY_NAME_LEN, clampString, sanitizeBannerDataUrl, sanitizeUiAccentColor } from '@chickadee/shared';
import { broadcastSpace, rememberBanner, rememberUiAccent, rooms, send, spaceNames, spaceOwners, spaces, type Connection } from '../state';
import { evaluateRoomsUpdate } from '../logic';
import { handleJoinRoom } from './room';

/**
 * Always keyed on the CONNECTION's space — the wire `spaceId` is ignored, so a
 * client can never rewrite another space's rooms. On deny, the sender ALONE is
 * resynced with the authoritative list so their optimistic local update reverts;
 * everyone else never sees the attempt.
 *
 * A deleted room's live session is emptied, or whoever is inside stays in a room
 * nobody's list shows. The sender is skipped: its own client leaves by itself.
 */
export function handleUpdateRooms(conn: Connection, roomsList: unknown): void {
  const spaceId = conn.space;
  const current = spaces.get(spaceId) ?? [];
  const isOwner = spaceOwners.get(spaceId) === conn.peer.userId;
  const decision = evaluateRoomsUpdate(current, roomsList, isOwner, conn.peer.userId);
  if (!decision.ok) {
    send(conn.socket, { type: 'rooms-updated', spaceId, rooms: current });
    return;
  }
  spaces.set(spaceId, decision.rooms);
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
 * Owner-gated, silent no-op on deny. The Space id (invite code) never changes,
 * so a rename can't strand offline members or shared invite codes on a diverged
 * copy. An unowned space stays un-renamable until someone claims it.
 *
 * Stored before broadcasting: the broadcast reaches only the sockets open right
 * now, so the record is what lets `welcome` re-sync everyone else on their next
 * connect. Sticky like the owner and banner — a Space emptying overnight must
 * not revert its name.
 */
export function handleRenameSpace(conn: Connection, newSpaceName: string): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId) return;
  const clampedName = clampString(newSpaceName, MAX_DISPLAY_NAME_LEN);

  if (!clampedName) return;

  spaceNames.set(spaceId, clampedName);
  broadcastSpace(spaceId, { type: 'space-renamed', spaceId, newSpaceName: clampedName }, conn);

  console.log(`[space-rename] space "${spaceId}" renamed to "${clampedName}"`);
}

/**
 * First-claim-wins, with no force/take-over — unlike the stage spotlight,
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

/**
 * Owner-gated, silent no-op on deny — a deterrent, not a security boundary.
 * Sanitizes before storing and broadcasting: this is the primary
 * amplification-DoS guard, since the banner fans out space-wide.
 */
export function handleSetBanner(conn: Connection, bannerDataUrl: unknown): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId) return;
  const safe = sanitizeBannerDataUrl(bannerDataUrl);
  rememberBanner(spaceId, { dataUrl: safe, setBy: conn.peer.userId });
  broadcastSpace(spaceId, { type: 'banner-state', spaceId, bannerDataUrl: safe, updatedBy: conn.peer.userId });
}

/**
 * Owner-gated, silent no-op on deny. Sanitizes before storing and broadcasting.
 */
export function handleSetSpaceUiAccent(conn: Connection, uiAccentColor: unknown): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId) return;
  const safe = sanitizeUiAccentColor(uiAccentColor);
  rememberUiAccent(spaceId, safe);
  broadcastSpace(spaceId, { type: 'space-ui-accent-state', spaceId, uiAccentColor: safe, updatedBy: conn.peer.userId });
}
