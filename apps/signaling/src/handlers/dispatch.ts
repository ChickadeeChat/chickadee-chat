import { isPeerMirror, type ClientMessage } from '@chickadee/shared';
import type { Connection } from '../state';
import { handleJoinRoom, relay } from './room';
import { relayFileFetchMessage, relayFileMessage } from './fileTransfer';
import { applyPeerMirror, handleChat } from './mirrors';
import { handleClaimSpotlight, handleReleaseSpotlight } from './spotlight';
import { handleSoundboardTrigger, relaySoundboardFetchMessage } from './soundboard';
import { relayChatImageFetchMessage } from './chatImage';
import { relaySharedFolderMessage } from './sharedFolder';
import { handleClaimOwnership, handleRenameSpace, handleSetBanner, handleSetSpaceUiAccent, handleUpdateRooms } from './spaceMeta';
import {
  handleBanUser,
  handleKickUser,
  handleSeedModeration,
  handleSetRoomLock,
  handleSetSoundboardMute,
  handleSetSpaceFallbacks,
  handleSetSpaceLock,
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
  } else if (
    msg.type === 'file-offer' ||
    msg.type === 'file-answer' ||
    msg.type === 'file-signal' ||
    msg.type === 'file-cancel'
  ) {
    relayFileMessage(conn, msg);
  } else if (
    msg.type === 'file-fetch-request' ||
    msg.type === 'file-fetch-signal' ||
    msg.type === 'file-fetch-cancel'
  ) {
    relayFileFetchMessage(conn, msg);
  } else if (isPeerMirror(msg)) {
    applyPeerMirror(conn, msg);
  } else if (msg.type === 'claim-spotlight') {
    handleClaimSpotlight(conn, msg.kind === 'camera' ? 'camera' : 'screen', Boolean(msg.force));
  } else if (msg.type === 'release-spotlight') {
    handleReleaseSpotlight(conn);
  } else if (msg.type === 'soundboard-trigger') {
    handleSoundboardTrigger(conn, msg.source, msg.clipId);
  } else if (
    msg.type === 'soundboard-fetch-request' ||
    msg.type === 'soundboard-fetch-signal' ||
    msg.type === 'soundboard-fetch-cancel'
  ) {
    relaySoundboardFetchMessage(conn, msg);
  } else if (
    msg.type === 'chat-image-fetch-request' ||
    msg.type === 'chat-image-fetch-signal' ||
    msg.type === 'chat-image-fetch-cancel'
  ) {
    relayChatImageFetchMessage(conn, msg);
  } else if (
    msg.type === 'shared-folder-fetch-request' ||
    msg.type === 'shared-folder-fetch-signal' ||
    msg.type === 'shared-folder-fetch-cancel' ||
    msg.type === 'shared-folder-notice'
  ) {
    relaySharedFolderMessage(conn, msg);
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
    handleKickUser(conn, msg.userId, msg.scope === 'space' ? 'space' : 'room');
  } else if (msg.type === 'ban-user') {
    handleBanUser(conn, msg.userId);
  } else if (msg.type === 'unban-user') {
    handleUnbanUser(conn, msg.userId);
  } else if (msg.type === 'set-room-lock') {
    handleSetRoomLock(conn, msg.room, msg.locked === true);
  } else if (msg.type === 'set-space-lock') {
    handleSetSpaceLock(conn, msg.locked === true);
  } else if (msg.type === 'set-space-shared-folders') {
    handleSetSpaceSharedFolders(conn, msg.off === true);
  } else if (msg.type === 'set-soundboard-mute') {
    handleSetSoundboardMute(conn, msg.userId, msg.muted === true);
  } else if (msg.type === 'set-space-fallbacks') {
    handleSetSpaceFallbacks(conn, msg.urls);
  } else if (msg.type === 'transfer-ownership') {
    handleTransferOwnership(conn, msg.toUserId);
  } else if (msg.type === 'seed-moderation') {
    handleSeedModeration(conn, msg.bannedUsers, msg.locked, msg.fallbackUrls, msg.spaceName, msg.sharedFoldersOff);
  } else if (msg.type === 'chat') {
    handleChat(conn, msg.text, msg.reaction, msg.mid, msg.replyTo, msg.image);
  }
}
