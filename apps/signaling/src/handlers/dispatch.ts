import { isPeerMirror, type ClientMessage } from '@chickadee/shared';
import type { Connection } from '../state';
import { handleJoinRoom, relay } from './room';
import { handleChat, handleWhisper } from './chat';
import { applyPeerMirror } from './mirrors';
import { handleClaimSpotlight, handleReleaseSpotlight } from './spotlight';
import { handleSoundboardTrigger } from './soundboard';
import { isSpaceRelay, relaySpaceMessage } from './spaceRelay';
import { handleClaimOwnership, handleRenameSpace, handleSetBanner, handleSetSpaceUiAccent, handleUpdateRooms } from './spaceMeta';
import {
  handleBanUser,
  handleKickUser,
  handleSeedModeration,
  handleSetRoomLock,
  handleSetSoundboardMute,
  handleSetSpaceFallbacks,
  handleSetSpaceLock,
  handleSetSpaceChat,
  handleSetSpaceSharedFolders,
  handleTransferOwnership,
  handleUnbanUser,
} from './moderation';

/**
 * Routes one message from a JOINED connection to its handler. The pre-join
 * cases (ping, check-space, join) stay in server.ts: they answer without a
 * Connection, which is exactly what this function requires.
 */
export function dispatchClientMessage(conn: Connection, msg: ClientMessage): void {
  if (msg.type === 'join-room') {
    handleJoinRoom(conn, msg.room);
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
  } else if (msg.type === 'update-rooms') {
    handleUpdateRooms(conn, msg.rooms);
  } else if (msg.type === 'rename-space') {
    handleRenameSpace(conn, msg.newSpaceName);
  } else if (msg.type === 'claim-ownership') {
    handleClaimOwnership(conn);
  } else if (msg.type === 'set-banner') {
    handleSetBanner(conn, msg.bannerDataUrl);
  } else if (msg.type === 'set-space-ui-accent') {
    handleSetSpaceUiAccent(conn, msg.uiAccentColor);
  } else if (msg.type === 'kick-user') {
    handleKickUser(conn, msg.userId, msg.scope);
  } else if (msg.type === 'ban-user') {
    handleBanUser(conn, msg.userId);
  } else if (msg.type === 'unban-user') {
    handleUnbanUser(conn, msg.userId);
  } else if (msg.type === 'set-room-lock') {
    handleSetRoomLock(conn, msg.room, msg.locked);
  } else if (msg.type === 'set-space-lock') {
    handleSetSpaceLock(conn, msg.locked);
  } else if (msg.type === 'set-space-shared-folders') {
    handleSetSpaceSharedFolders(conn, msg.off);
  } else if (msg.type === 'set-space-chat') {
    handleSetSpaceChat(conn, msg.off);
  } else if (msg.type === 'set-soundboard-mute') {
    handleSetSoundboardMute(conn, msg.userId, msg.muted);
  } else if (msg.type === 'set-space-fallbacks') {
    handleSetSpaceFallbacks(conn, msg.urls);
  } else if (msg.type === 'transfer-ownership') {
    handleTransferOwnership(conn, msg.toUserId);
  } else if (msg.type === 'seed-moderation') {
    handleSeedModeration(conn, msg.bannedUsers, msg.locked, msg.fallbackUrls, msg.spaceName, msg.sharedFoldersOff, msg.spaceChatOff);
  } else if (msg.type === 'chat') {
    handleChat(conn, msg);
  } else if (msg.type === 'whisper') {
    handleWhisper(conn, msg);
  }
}
