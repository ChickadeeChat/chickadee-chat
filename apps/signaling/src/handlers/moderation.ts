import {
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  clampString,
  sanitizeBannedUsers,
  sanitizeSignalingEndpoints,
  type BannedUser,
} from '@chickadee/shared';
import {
  broadcast,
  broadcastSpace,
  roomLocks,
  roomModeratorId,
  rooms,
  send,
  soundboardMutes,
  spaceBans,
  spaceConnections,
  spaceFallbacks,
  spaceLocks,
  spaceNames,
  spaceOwners,
  spacePresence,
  spaceSharedFoldersOff,
  spaceTimeouts,
  type Connection,
} from '../state';
import { canModerate, shouldAdoptSeed, type ModAction } from '../logic';
import { handleJoinRoom } from './room';

/**
 * Every entry point opens with the pure `canModerate` matrix and is a silent
 * no-op on deny — a deterrent for a friends app, not a security boundary.
 * Moderator authority is derived on demand from the room Map's insertion order,
 * never stored.
 */

/** Ghost cleanup guarantees at most one. */
function findConnByUserId(spaceId: string, userId: string): Connection | null {
  const conns = spaceConnections.get(spaceId);
  if (!conns) return null;
  for (const conn of conns.values()) {
    if (conn.peer.userId === userId) return conn;
  }
  return null;
}

/** The target may be offline. */
function authorityCtx(conn: Connection, targetUserId: string) {
  const target = targetUserId ? findConnByUserId(conn.space, targetUserId) : null;
  return {
    target,
    ctx: {
      isOwner: spaceOwners.get(conn.space) === conn.peer.userId,
      isModerator: conn.room != null && roomModeratorId(conn.room) === conn.peer.id,
      targetInActorRoom: target != null && target.room != null && target.room === conn.room,
      targetIsOwner: targetUserId !== '' && spaceOwners.get(conn.space) === targetUserId,
      targetIsSelf: targetUserId === conn.peer.userId,
    },
  };
}

function allowed(conn: Connection, action: ModAction, targetUserId: string): { target: Connection | null } | null {
  const { target, ctx } = authorityCtx(conn, targetUserId);
  return canModerate(action, ctx) ? { target } : null;
}

/** Strips the `spaceId:` prefix from a composite room key. */
function bareRoomId(spaceId: string, fullRoomId: string): string {
  return fullRoomId.slice(spaceId.length + 1);
}

function banListOf(spaceId: string): BannedUser[] {
  const bans = spaceBans.get(spaceId);
  if (!bans) return [];
  return [...bans.entries()].map(([userId, displayName]) => ({ userId, displayName }));
}

/**
 * Used on ban, so the banned user neither lingers in the USERS list nor stays on
 * the locked-space presence allowlist.
 */
function evictPresence(spaceId: string, userId: string): void {
  const presenceMap = spacePresence.get(spaceId);
  if (presenceMap?.delete(userId)) {
    broadcastSpace(spaceId, { type: 'space-peer-remove', userId });
  }
  const timeouts = spaceTimeouts.get(spaceId);
  const timer = timeouts?.get(userId);
  if (timer) {
    clearTimeout(timer);
    timeouts!.delete(userId);
  }
}

/** A NORMAL close (no listener stripping, unlike ghost cleanup), so 'close' runs handleDisconnect's full cleanup. */
function closeModerated(target: Connection, reason: 'kicked' | 'banned'): void {
  send(target.socket, { type: 'kicked', scope: 'space', reason });
  target.socket.close(4000, reason);
}

export function handleKickUser(conn: Connection, targetUserId: unknown, scope: 'room' | 'space'): void {
  const userId = clampString(targetUserId, MAX_ID_LEN);
  if (!userId) return;
  const grant = allowed(conn, scope === 'room' ? 'kick-room' : 'kick-space', userId);
  if (!grant || !grant.target) return;
  const target = grant.target;

  if (scope === 'room') {
    if (!target.room) return;
    send(target.socket, { type: 'kicked', scope: 'room', room: bareRoomId(conn.space, target.room), reason: 'kicked' });
    // The existing lobby-return path, so the leave re-derives the moderator like
    // any other departure.
    handleJoinRoom(target, null);
    console.log(`[kick-room] ${conn.peer.displayName} kicked ${target.peer.displayName} from their room`);
  } else {
    closeModerated(target, 'kicked');
    console.log(`[kick-space] ${conn.peer.displayName} kicked ${target.peer.displayName} from space "${conn.space}"`);
  }
}

export function handleBanUser(conn: Connection, targetUserId: unknown): void {
  const userId = clampString(targetUserId, MAX_ID_LEN);
  if (!userId) return;
  const grant = allowed(conn, 'ban', userId);
  if (!grant) return;
  const spaceId = conn.space;

  // Capture the best display name we have before the target vanishes.
  const displayName =
    grant.target?.peer.displayName ?? spacePresence.get(spaceId)?.get(userId)?.peer.displayName ?? '';

  const bans = spaceBans.get(spaceId) ?? new Map<string, string>();
  bans.set(userId, displayName);
  spaceBans.set(spaceId, bans);

  // Evict presence BEFORE closing the socket so handleDisconnect (fired by the
  // close) finds no roster entry and doesn't re-broadcast them as "offline".
  evictPresence(spaceId, userId);
  if (grant.target) closeModerated(grant.target, 'banned');

  broadcastSpace(spaceId, { type: 'ban-state', spaceId, bannedUsers: banListOf(spaceId) });
  console.log(`[ban] ${conn.peer.displayName} banned userId ${userId} from space "${spaceId}"`);
}

export function handleUnbanUser(conn: Connection, targetUserId: unknown): void {
  const userId = clampString(targetUserId, MAX_ID_LEN);
  if (!userId) return;
  if (!allowed(conn, 'unban', userId)) return;
  const bans = spaceBans.get(conn.space);
  if (!bans?.delete(userId)) return;
  broadcastSpace(conn.space, { type: 'ban-state', spaceId: conn.space, bannedUsers: banListOf(conn.space) });
  console.log(`[unban] ${conn.peer.displayName} unbanned userId ${userId} in space "${conn.space}"`);
}

export function handleSetRoomLock(conn: Connection, room: unknown, locked: boolean): void {
  const bare = clampString(room, MAX_ID_LEN);
  if (!bare) return;
  const grant = allowed(conn, 'lock-room', '');
  if (!grant) return;
  const fullRoomId = `${conn.space}:${bare}`;
  const isOwner = spaceOwners.get(conn.space) === conn.peer.userId;
  // Operand rules beyond the authority matrix: a moderator may lock only their
  // own room, and only an ACTIVE room session can be locked — locks are cleared
  // when a room empties, so locking an empty one creates a lock nothing clears.
  if (!isOwner && fullRoomId !== conn.room) return;
  const members = rooms.get(fullRoomId);
  if (!members) return;

  const changed = locked ? !roomLocks.has(fullRoomId) : roomLocks.delete(fullRoomId);
  if (!changed) return;
  // Only on the change: re-snapshotting on a repeated lock would drop anyone mid-reconnect.
  if (locked) roomLocks.set(fullRoomId, new Set([...members.values()].map((c) => c.peer.userId)));
  broadcastSpace(conn.space, { type: 'room-lock-state', spaceId: conn.space, room: bare, locked });
  console.log(`[room-lock] ${conn.peer.displayName} ${locked ? 'locked' : 'unlocked'} room "${fullRoomId}"`);
}

/**
 * Unlike every other command here, a deny is silent but a GRANT is announced to
 * the room rather than only enforced at the relay: the target plays its own
 * clips optimistically, so a silent drop would leave them hearing themselves and
 * reaching nobody. Broadcast room-only, since nothing outside the room renders it.
 */
export function handleSetSoundboardMute(conn: Connection, userId: unknown, muted: boolean): void {
  const targetUserId = clampString(userId, MAX_ID_LEN);
  if (!targetUserId) return;
  const grant = allowed(conn, 'mute-soundboard', targetUserId);
  if (!grant) return;
  // Scoped to the TARGET's room, never the actor's. They are the same room for a
  // moderator (the matrix confines them to it), but an owner may act across
  // rooms, and keying on theirs would file the mute against a room the target is
  // not in — a no-op that still reported success. Also rules out a target who is
  // offline or in the lobby, where there is no soundboard to mute.
  const room = grant.target?.room;
  if (!room) return;

  const key = `${room}:${targetUserId}`;
  const changed = muted ? !soundboardMutes.has(key) : soundboardMutes.delete(key);
  if (muted) soundboardMutes.add(key);
  if (!changed) return;
  broadcast(room, { type: 'soundboard-mute-state', room: bareRoomId(conn.space, room), userId: targetUserId, muted });
  console.log(`[soundboard-mute] ${conn.peer.displayName} ${muted ? 'muted' : 'unmuted'} userId ${targetUserId} in room "${room}"`);
}

export function handleSetSpaceLock(conn: Connection, locked: boolean): void {
  if (!allowed(conn, 'lock-space', '')) return;
  if (spaceLocks.get(conn.space) === locked) return;
  spaceLocks.set(conn.space, locked);
  broadcastSpace(conn.space, { type: 'space-lock-state', spaceId: conn.space, locked });
  console.log(`[space-lock] ${conn.peer.displayName} ${locked ? 'locked' : 'unlocked'} space "${conn.space}"`);
}

/** Saved like the lock: every member persists it, so the owner can re-seed it after a restart. */
export function handleSetSpaceSharedFolders(conn: Connection, off: boolean): void {
  if (!allowed(conn, 'shared-folders', '')) return;
  if (spaceSharedFoldersOff.get(conn.space) === off) return;
  spaceSharedFoldersOff.set(conn.space, off);
  broadcastSpace(conn.space, { type: 'space-shared-folders-state', spaceId: conn.space, off });
  console.log(`[shared-folders] ${conn.peer.displayName} turned shared folders ${off ? 'off' : 'on'} in space "${conn.space}"`);
}

/**
 * Broadcast space-wide so every member persists a local copy: the point is that
 * the list is already on disk when the primary is unreachable, and it obviously
 * cannot be fetched from that server at that moment.
 */
export function handleSetSpaceFallbacks(conn: Connection, urls: unknown): void {
  if (!allowed(conn, 'set-fallbacks', '')) return;
  const next = sanitizeSignalingEndpoints(urls);
  const current = spaceFallbacks.get(conn.space);
  // The owner's client re-sends on reconnect, so an unchanged list must not fan
  // out to the whole Space for nothing.
  if (current && current.length === next.length && current.every((u, i) => u === next[i])) return;
  spaceFallbacks.set(conn.space, next);
  broadcastSpace(conn.space, { type: 'space-fallbacks-state', spaceId: conn.space, urls: next });
  console.log(`[space-fallbacks] ${conn.peer.displayName} set ${next.length} backup server(s) for space "${conn.space}"`);
}

export function handleTransferOwnership(conn: Connection, toUserId: unknown): void {
  const userId = clampString(toUserId, MAX_ID_LEN);
  if (!userId || userId === conn.peer.userId) return;
  if (!allowed(conn, 'transfer', '')) return;
  // An absent (or mistyped) userId would strand the Space with an unreachable owner.
  if (!findConnByUserId(conn.space, userId)) return;
  spaceOwners.set(conn.space, userId);
  broadcastSpace(conn.space, { type: 'owner-state', spaceId: conn.space, ownerId: userId });
  console.log(`[transfer-ownership] space "${conn.space}" owner -> userId ${userId}`);
}

/**
 * Apply-if-absent (see shouldAdoptSeed) makes duplicate or late seeds harmless
 * no-ops, so the client needs no careful ordering against the ownership
 * re-claim flow.
 */
export function handleSeedModeration(
  conn: Connection,
  bannedUsers: unknown,
  locked: unknown,
  fallbackUrls: unknown,
  spaceName: unknown,
  sharedFoldersOff: unknown,
): void {
  const spaceId = conn.space;
  if (spaceOwners.get(spaceId) !== conn.peer.userId) return;
  const { adoptBans, adoptLock, adoptFallbacks, adoptName, adoptSharedFolders } = shouldAdoptSeed({
    hasBanRecord: spaceBans.has(spaceId),
    hasLockRecord: spaceLocks.has(spaceId),
    hasFallbackRecord: spaceFallbacks.has(spaceId),
    hasNameRecord: spaceNames.has(spaceId),
    hasSharedFoldersRecord: spaceSharedFoldersOff.has(spaceId),
  });
  if (adoptBans) {
    const seed = sanitizeBannedUsers(bannedUsers);
    spaceBans.set(spaceId, new Map(seed.map((b) => [b.userId, b.displayName])));
    if (seed.length > 0) {
      broadcastSpace(spaceId, { type: 'ban-state', spaceId, bannedUsers: seed });
    }
  }
  if (adoptLock) {
    const flag = locked === true;
    spaceLocks.set(spaceId, flag);
    if (flag) {
      broadcastSpace(spaceId, { type: 'space-lock-state', spaceId, locked: flag });
    }
  }
  if (adoptSharedFolders) {
    const off = sharedFoldersOff === true;
    spaceSharedFoldersOff.set(spaceId, off);
    if (off) {
      broadcastSpace(spaceId, { type: 'space-shared-folders-state', spaceId, off });
    }
  }
  if (adoptFallbacks) {
    const seed = sanitizeSignalingEndpoints(fallbackUrls);
    spaceFallbacks.set(spaceId, seed);
    if (seed.length > 0) {
      broadcastSpace(spaceId, { type: 'space-fallbacks-state', spaceId, urls: seed });
    }
  }
  // Owner-only, unlike the banner's any-joiner reseed: a non-owner's local copy
  // may be a parseSpaceName guess off the invite-code slug, which would outrank
  // a real name the seeder simply never saw.
  let adoptedName = false;
  if (adoptName) {
    const seed = clampString(spaceName, MAX_DISPLAY_NAME_LEN);
    if (seed) {
      spaceNames.set(spaceId, seed);
      broadcastSpace(spaceId, { type: 'space-renamed', spaceId, newSpaceName: seed });
      adoptedName = true;
    }
  }
  if (adoptBans || adoptLock || adoptSharedFolders || adoptFallbacks || adoptedName) {
    console.log(`[seed-moderation] space "${spaceId}" restored from owner's persisted copy`);
  }
}
