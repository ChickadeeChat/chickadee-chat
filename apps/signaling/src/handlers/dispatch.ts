import { isPeerMirror, type ClientMessage } from '@chickadee/shared';
import { ROOM_SWITCH_RATE_LIMIT, ROOM_SWITCH_RATE_WINDOW_MS } from '../config';
import { deferPastLimit, type Connection } from '../state';
import { handleJoinRoom, handleRehome, relay } from './room';
import { handleChat, handleRoll, handleWhisper } from './chat';
import { applyPeerMirror } from './mirrors';
import { handleClaimSpotlight, handleReleaseSpotlight } from './spotlight';
import { handleSoundboardStop, handleSoundboardTrigger } from './soundboard';
import { isSpaceRelay, relaySpaceMessage } from './spaceRelay';
import { handleClaimOwnership, handleRenameSpace, handleSetBanner, handleSetSpaceNote, handleSetSpaceUiAccent, handleUpdateRooms } from './spaceMeta';
import {
  handleKickUser,
  handleMoveSpace,
  handleSeedLedger,
  handleSeedModeration,
  handleSetLedger,
  handleSetRoomLock,
  handleSetSoundboardMute,
  handleSetSpaceFallbacks,
  handleTransferOwnership,
} from './moderation';

/** What a joined socket may send: the pre-join cases (ping, check-space, host-addresses, join) are answered in socketSession.ts, without a Connection. */
export type JoinedMessage = Exclude<ClientMessage, { type: 'ping' | 'check-space' | 'host-addresses' | 'join' }>;

/** Routes one message from a JOINED connection to its handler; a type with no arm fails the build. */
export function dispatchClientMessage(conn: Connection, msg: JoinedMessage): void {
  if (msg.type === 'join-room') {
    deferPastLimit((conn.roomSwitches ??= {}), conn, ROOM_SWITCH_RATE_LIMIT, ROOM_SWITCH_RATE_WINDOW_MS, () => handleJoinRoom(conn, msg.room));
    return;
  }

  if (msg.type === 'offer' || msg.type === 'answer' || msg.type === 'ice-candidate' || msg.type === 'relink') {
    relay(conn, msg);
  } else if (isSpaceRelay(msg)) {
    relaySpaceMessage(conn, msg);
  } else if (isPeerMirror(msg)) {
    applyPeerMirror(conn, msg);
  } else if (msg.type === 'claim-spotlight') {
    handleClaimSpotlight(conn, msg.kind, msg.force ?? false);
  } else if (msg.type === 'release-spotlight') {
    handleReleaseSpotlight(conn);
  } else if (msg.type === 'soundboard-trigger') {
    handleSoundboardTrigger(conn, msg.source, msg.clipId);
  } else if (msg.type === 'soundboard-stop') {
    handleSoundboardStop(conn);
  } else if (msg.type === 'update-rooms') {
    handleUpdateRooms(conn, msg.rooms, msg.rev);
  } else if (msg.type === 'rename-space') {
    handleRenameSpace(conn, msg.box);
  } else if (msg.type === 'claim-ownership') {
    handleClaimOwnership(conn);
  } else if (msg.type === 'set-banner') {
    handleSetBanner(conn, msg.box);
  } else if (msg.type === 'set-space-ui-accent') {
    handleSetSpaceUiAccent(conn, msg.box);
  } else if (msg.type === 'set-space-note') {
    handleSetSpaceNote(conn, msg.box);
  } else if (msg.type === 'kick-user') {
    handleKickUser(conn, msg.userId, msg.scope);
  } else if (msg.type === 'set-room-lock') {
    handleSetRoomLock(conn, msg.room, msg.locked);
  } else if (msg.type === 'set-soundboard-mute') {
    handleSetSoundboardMute(conn, msg.userId, msg.muted);
  } else if (msg.type === 'set-space-fallbacks') {
    handleSetSpaceFallbacks(conn, msg.urls);
  } else if (msg.type === 'transfer-ownership') {
    handleTransferOwnership(conn, msg.toUserId, msg.sig);
  } else if (msg.type === 'seed-moderation') {
    handleSeedModeration(conn, msg);
  } else if (msg.type === 'set-ledger') {
    handleSetLedger(conn, msg.ledger);
  } else if (msg.type === 'seed-ledger') {
    handleSeedLedger(conn, msg.ledger);
  } else if (msg.type === 'move-space') {
    handleMoveSpace(conn, msg);
  } else if (msg.type === 'rehome') {
    handleRehome(conn);
  } else if (msg.type === 'chat') {
    handleChat(conn, msg);
  } else if (msg.type === 'whisper') {
    handleWhisper(conn, msg);
  } else if (msg.type === 'roll') {
    handleRoll(conn, msg);
  } else {
    msg satisfies never;
  }
}
