import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  MAX_DISPLAY_NAME_LEN,
  MAX_PEERS_HYBRID,
  MAX_VOICE_PREF_LEN,
  clampString,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizeBannerDataUrl,
  sanitizeUiAccentColor,
  sanitizeCustomStatus,
  sanitizeIdentityToken,
  sanitizeSoundboardClips,
  sanitizeStatus,
  type ClientMessage,
  type Peer,
  type PeerId,
  type Room,
  type RoomId,
  type SpacePresence,
} from '@chickadee/shared';
import { MAX_IDENTITIES_PER_SPACE, MAX_SPACE_MEMBERS } from '../config';
import {
  broadcast,
  broadcastSpace,
  clearRoomSoundboardState,
  mutedSoundboardsIn,
  rememberBanner,
  rememberUiAccent,
  roomLocks,
  roomModeratorId,
  roomSoundboardOff,
  rooms,
  scheduleSpaceCleanup,
  send,
  spaceBanners,
  spaceUiAccents,
  spaceBans,
  spaceConnections,
  spaceGraceTimers,
  spaceIdentities,
  spaceFallbacks,
  spaceLocks,
  spaceNames,
  spaceOwners,
  spacePresence,
  spaceTimeouts,
  spaces,
  spotlights,
  syncRoomModerator,
  touchStickySpace,
  type Connection,
} from '../state';
import {
  evaluateIdentityClaim,
  evaluateJoinGate,
  evaluateRoomEntry,
  evaluateSpaceCapacity,
  planLruEvictions,
  sanitizeJoinRequest,
} from '../logic';
import { clearSpotlightIfHeld } from './spotlight';

/**
 * Ban list + space lock. A locked space still admits the owner and anyone the
 * presence roster knows (members and <10-min-offline reconnects).
 */
function admitToSpace(socket: WebSocket, spaceId: string, userId: string, isOwner: boolean): boolean {
  const gate = evaluateJoinGate({
    isBanned: !!userId && (spaceBans.get(spaceId)?.has(userId) ?? false),
    spaceLocked: spaceLocks.get(spaceId) ?? false,
    isOwner,
    knownToPresence: !!userId && (spacePresence.get(spaceId)?.has(userId) ?? false),
  });
  if (gate === 'ok') return true;
  send(socket, { type: 'join-denied', spaceId, reason: gate });
  return false;
}

/**
 * Counted by distinct userId, and an existing member is always readmitted, so a
 * reconnect racing its own ghost can't be locked out of a full Space.
 */
function admitSpaceCapacity(socket: WebSocket, spaceId: string, userId: string): boolean {
  const memberUserIds = new Set<string>();
  for (const c of spaceConnections.get(spaceId)?.values() ?? []) memberUserIds.add(c.peer.userId);
  const verdict = evaluateSpaceCapacity({
    memberCount: memberUserIds.size,
    alreadyMember: !!userId && memberUserIds.has(userId),
    cap: MAX_SPACE_MEMBERS,
  });
  if (verdict !== 'space-full') return true;
  console.warn(`[join] rejected: space "${spaceId}" at capacity (${memberUserIds.size}/${MAX_SPACE_MEMBERS})`);
  send(socket, { type: 'join-denied', spaceId, reason: 'space-full' });
  return false;
}

/** Binds userId to its per-space token: adopt-if-absent, enforce-if-present. */
function claimIdentity(socket: WebSocket, spaceId: string, userId: string, presented: unknown): boolean {
  if (!userId) return true;
  const identities = spaceIdentities.get(spaceId);
  const claim = evaluateIdentityClaim({
    stored: identities?.get(userId),
    presented: sanitizeIdentityToken(presented),
  });
  if (claim.verdict === 'deny') {
    console.warn(`[join] rejected: identity conflict for userId ${userId} in space "${spaceId}"`);
    send(socket, { type: 'join-denied', spaceId, reason: 'identity-conflict' });
    return false;
  }
  if (claim.verdict === 'adopt') {
    const map = identities ?? new Map<string, string>();
    map.set(userId, claim.token);
    spaceIdentities.set(spaceId, map);
    // Unlike bans, this map grows with every distinct userId that has ever
    // joined, so a client cycling userIds could inflate one Space indefinitely.
    // Evicting a binding just makes that userId claimable again.
    for (const stale of planLruEvictions(map.keys(), map.size, MAX_IDENTITIES_PER_SPACE)) {
      map.delete(stale);
    }
  } else if (identities && claim.verdict === 'ok' && identities.has(userId)) {
    // Refresh LRU recency, so the eviction above reaches dormant identities
    // rather than the earliest-bound ones.
    const token = identities.get(userId)!;
    identities.delete(userId);
    identities.set(userId, token);
  }
  return true;
}

/** Closes any live connection already holding this userId — a reconnect on a
 *  half-open socket the server hasn't reaped yet. */
function evictGhosts(spaceId: string, userId: string): void {
  if (!userId) return;
  const spaceConns = spaceConnections.get(spaceId);
  if (!spaceConns) return;
  const ghosts = [...spaceConns.values()].filter((conn) => conn.peer.userId === userId);
  for (const ghost of ghosts) {
    console.log(`[join-cleanup] closing ghost connection for userId ${userId} (${ghost.peer.id})`);
    ghost.socket.removeAllListeners('close');
    ghost.socket.removeAllListeners('error');
    ghost.socket.close();
    handleDisconnect(ghost);
  }
}

/** Room lock beats the cap; the owner bypasses the lock but never the cap. */
function admitToRoom(
  socket: WebSocket,
  spaceId: string,
  room: string,
  fullRoomId: RoomId,
  memberCount: number,
  isOwner: boolean,
  cap: number,
): boolean {
  const entry = evaluateRoomEntry({
    locked: roomLocks.has(fullRoomId),
    isOwner,
    memberCount,
    cap,
  });
  if (entry === 'room-locked') {
    send(socket, { type: 'join-denied', spaceId, reason: 'room-locked' });
    return false;
  }
  if (entry === 'full') {
    send(socket, { type: 'room-full', room });
    return false;
  }
  return true;
}

function buildPeer(id: PeerId, userId: string, msg: Extract<ClientMessage, { type: 'join' }>): Peer {
  return {
    id,
    // Tolerant: fall back to the session id if a client omits a stable userId.
    userId: userId || id,
    displayName: clampString(msg.displayName, MAX_DISPLAY_NAME_LEN) || 'Anonymous',
    muted: false,
    speaking: false,
    cameraOn: false,
    screenStreamId: null,
    deafened: false,
    status: sanitizeStatus(msg.status),
    customStatus: sanitizeCustomStatus(msg.customStatus),
    avatarDataUrl: sanitizeAvatarDataUrl(msg.avatarDataUrl),
    voicePreference: clampString(msg.voicePreference, MAX_VOICE_PREF_LEN),
    accentColor: sanitizeAccentColor(msg.accentColor),
    wantsVideo: true,
    videoSubscriptions: [],
    soundboardClips: sanitizeSoundboardClips(msg.soundboardClips),
  };
}

/**
 * Resurrect-from-the-joining-client, the same discipline as the room-list seed.
 * Any joiner may seed these: unlike ownership, a wrong seed is a stale picture
 * until the owner re-sends, not a trust concern. Only a NON-NULL value seeds — a
 * joiner with no cached banner must not lock the map to "no banner" ahead of the
 * owner's rejoin, wiping a real one it never saw.
 *
 * Runs after the connection is registered in spaceConnections and before
 * `welcome` reads the banner back. That ordering is load-bearing: both LRUs
 * treat "no live connections" as evictable, so running it while the joiner is
 * still unregistered leaves the Space looking idle — and a full map whose older
 * entries are all live would evict the sticky state of the Space being joined.
 */
function seedStickySpaceState(spaceId: string, msg: Extract<ClientMessage, { type: 'join' }>, userId: string): void {
  if (!spaceBanners.has(spaceId) && msg.bannerDataUrl != null) {
    rememberBanner(spaceId, { dataUrl: sanitizeBannerDataUrl(msg.bannerDataUrl), setBy: userId });
  }
  if (!spaceUiAccents.has(spaceId) && msg.uiAccentColor != null) {
    rememberUiAccent(spaceId, sanitizeUiAccentColor(msg.uiAccentColor));
  }
  // Demonstrably in use — refresh recency and evict whatever idle Space is now
  // the oldest thing still held.
  touchStickySpace(spaceId);
}

/** The joiner persists the ban list, so a future owner can re-seed it after a
 *  server restart. */
function sendWelcome(
  conn: Connection,
  spaceId: string,
  fullRoomId: RoomId | null,
  existingPeers: Peer[],
  spaceRooms: Room[],
  wasEmpty: boolean,
): void {
  const joinSpotlight = fullRoomId ? spotlights.get(fullRoomId) : undefined;
  const spaceBanList = spaceBans.get(spaceId);
  const spacePrefix = `${spaceId}:`;
  send(conn.socket, {
    type: 'welcome',
    selfId: conn.peer.id,
    peers: existingPeers,
    rooms: spaceRooms,
    wasEmpty,
    spotlightHolderId: joinSpotlight?.holderId ?? null,
    spotlightKind: joinSpotlight?.kind ?? null,
    ownerId: spaceOwners.get(spaceId) ?? null,
    bannerDataUrl: spaceBanners.get(spaceId)?.dataUrl ?? null,
    uiAccentColor: spaceUiAccents.get(spaceId) ?? null,
    // Computed after the joiner is in the room map, so a first joiner sees
    // themselves as moderator.
    moderatorId: roomModeratorId(fullRoomId),
    // Room-scoped like moderatorId, so a mid-joiner inherits both.
    mutedSoundboards: fullRoomId ? mutedSoundboardsIn(fullRoomId) : [],
    roomSoundboardOff: fullRoomId ? roomSoundboardOff.has(fullRoomId) : false,
    lockedRooms: [...roomLocks].filter((id) => id.startsWith(spacePrefix)).map((id) => id.slice(spacePrefix.length)),
    spaceLocked: spaceLocks.get(spaceId) ?? false,
    bannedUsers: spaceBanList ? [...spaceBanList.entries()].map(([uid, displayName]) => ({ userId: uid, displayName })) : [],
    // Space-scoped like the two above, so it rides the fresh-join welcome only
    // (a room-switch welcome omits it, and omission means "no update").
    fallbackSignalingUrls: spaceFallbacks.get(spaceId) ?? [],
    // Omitted entirely when the server has no record, so a post-restart welcome
    // can't overwrite a client's own name with a blank before the owner reseeds.
    ...(spaceNames.has(spaceId) ? { spaceName: spaceNames.get(spaceId)! } : {}),
  });
}

export function handleJoin(socket: WebSocket, msg: Extract<ClientMessage, { type: 'join' }>): Connection | null {
  const sanitized = sanitizeJoinRequest(msg);
  if (!sanitized) return null;
  const { spaceId, userId, room, joinRooms } = sanitized;
  const isOwner = !!userId && spaceOwners.get(spaceId) === userId;

  // Every gate runs BEFORE evictGhosts, and that order is load-bearing rather
  // than incidental: the cleanup closes any live connection holding this userId,
  // so a gate running after it would let an impostor forcibly disconnect the real
  // user on every attempt even though the join itself goes on to be rejected.
  if (!admitToSpace(socket, spaceId, userId, isOwner)) return null;
  if (!admitSpaceCapacity(socket, spaceId, userId)) return null;
  if (!claimIdentity(socket, spaceId, userId, msg.identityToken)) return null;

  evictGhosts(spaceId, userId);

  const fullRoomId = room ? `${spaceId}:${room}` : null;
  const members = fullRoomId ? (rooms.get(fullRoomId) ?? new Map<PeerId, Connection>()) : null;
  if (members && fullRoomId && room) {
    if (!admitToRoom(socket, spaceId, room, fullRoomId, members.size, isOwner, MAX_PEERS_HYBRID)) return null;
  }

  const peer = buildPeer(randomUUID(), userId, msg);
  const conn: Connection = { socket, peer, space: spaceId, room: fullRoomId };

  const wasEmpty = !spaces.has(spaceId);
  if (wasEmpty && joinRooms.length > 0) {
    spaces.set(spaceId, joinRooms);
  }
  const spaceRooms = spaces.get(spaceId) ?? joinRooms;

  // Snapshot existing peers before adding the newcomer.
  const existingPeers: Peer[] = members ? [...members.values()].map((c) => c.peer) : [];

  if (fullRoomId && members) {
    members.set(peer.id, conn);
    rooms.set(fullRoomId, members);
  }

  const spaceConns = spaceConnections.get(spaceId) ?? new Map<PeerId, Connection>();
  spaceConns.set(peer.id, conn);
  spaceConnections.set(spaceId, spaceConns);

  // Someone is here again — cancel any pending grace teardown for this space.
  const grace = spaceGraceTimers.get(spaceId);
  if (grace) {
    clearTimeout(grace);
    spaceGraceTimers.delete(spaceId);
  }

  seedStickySpaceState(spaceId, msg, peer.userId);
  sendWelcome(conn, spaceId, fullRoomId, existingPeers, spaceRooms, wasEmpty);

  const presenceMap = spacePresence.get(spaceId) ?? new Map<string, SpacePresence>();
  const presence: SpacePresence = { peer, roomId: room };
  presenceMap.set(peer.userId, presence);
  spacePresence.set(spaceId, presenceMap);

  const timeouts = spaceTimeouts.get(spaceId);
  if (timeouts) {
    const timer = timeouts.get(peer.userId);
    if (timer) {
      clearTimeout(timer);
      timeouts.delete(peer.userId);
    }
  }

  send(socket, { type: 'space-presence', presence: Array.from(presenceMap.values()) });
  broadcastSpace(spaceId, { type: 'space-peer-update', presence }, conn);

  if (fullRoomId) {
    broadcast(fullRoomId, { type: 'peer-joined', peer }, peer.id);
    console.log(`[join] ${peer.displayName} (${peer.id}) -> room "${fullRoomId}" (${members!.size}/${MAX_PEERS_HYBRID})`);
  } else {
    console.log(`[join] ${peer.displayName} (${peer.id}) -> Space "${spaceId}" (no room)`);
  }

  return conn;
}

export function handleJoinRoom(conn: Connection, newRoom: RoomId | null): void {
  const oldFullRoomId = conn.room;
  const newFullRoomId = newRoom ? `${conn.space}:${newRoom}` : null;
  if (oldFullRoomId === newFullRoomId) return;

  const spaceRooms = spaces.get(conn.space) ?? [];

  if (oldFullRoomId) {
    // Free the stage if the leaver held it, before dropping them from the room.
    clearSpotlightIfHeld(oldFullRoomId, conn.peer.id);
    const members = rooms.get(oldFullRoomId);
    if (members) {
      const prevMod = roomModeratorId(oldFullRoomId);
      members.delete(conn.peer.id);
      broadcast(oldFullRoomId, { type: 'peer-left', peerId: conn.peer.id });
      console.log(`[leave-room] ${conn.peer.displayName} (${conn.peer.id}) <- room "${oldFullRoomId}" (${members.size})`);
      if (members.size === 0) {
        rooms.delete(oldFullRoomId);
        spotlights.delete(oldFullRoomId);
        // Room locks are session-scoped: the lock dies with the room.
        roomLocks.delete(oldFullRoomId);
        clearRoomSoundboardState(oldFullRoomId);
      } else {
        // Moderator = longest-present; announce if the departure passed it on.
        syncRoomModerator(oldFullRoomId, prevMod);
      }
    }
  }

  if (!newRoom) {
    conn.peer.cameraOn = false;
    conn.peer.screenStreamId = null;
  }

  if (newRoom && newFullRoomId) {
    const members = rooms.get(newFullRoomId) ?? new Map<PeerId, Connection>();
    const entry = evaluateRoomEntry({
      locked: roomLocks.has(newFullRoomId),
      isOwner: spaceOwners.get(conn.space) === conn.peer.userId,
      memberCount: members.size,
      cap: MAX_PEERS_HYBRID,
    });
    if (entry === 'room-locked') {
      send(conn.socket, { type: 'join-denied', spaceId: conn.space, reason: 'room-locked' });
      conn.room = null;
    } else if (entry === 'full') {
      send(conn.socket, { type: 'room-full', room: newRoom });
      conn.room = null;
    } else {
      conn.room = newFullRoomId;
      const existingPeers = [...members.values()].map((c) => c.peer);
      members.set(conn.peer.id, conn);
      rooms.set(newFullRoomId, members);

      // Computed post-insert, so a first joiner sees themselves as moderator.
      const roomSpotlight = spotlights.get(newFullRoomId);
      send(conn.socket, {
        type: 'welcome',
        selfId: conn.peer.id,
        peers: existingPeers,
        rooms: spaceRooms,
        spotlightHolderId: roomSpotlight?.holderId ?? null,
        spotlightKind: roomSpotlight?.kind ?? null,
        moderatorId: roomModeratorId(newFullRoomId),
        mutedSoundboards: mutedSoundboardsIn(newFullRoomId),
        roomSoundboardOff: roomSoundboardOff.has(newFullRoomId),
      });

      broadcast(newFullRoomId, { type: 'peer-joined', peer: conn.peer }, conn.peer.id);
      console.log(`[join-room] ${conn.peer.displayName} (${conn.peer.id}) -> room "${newFullRoomId}" (${members.size}/${MAX_PEERS_HYBRID})`);
    }
  } else {
    conn.room = null;
    // Empty peers, so the client tears its mesh down.
    send(conn.socket, { type: 'welcome', selfId: conn.peer.id, peers: [], rooms: spaceRooms });
    console.log(`[leave-room-complete] ${conn.peer.displayName} (${conn.peer.id}) -> no room`);
  }

  const presenceMap = spacePresence.get(conn.space);
  if (presenceMap) {
    const p = presenceMap.get(conn.peer.userId);
    if (p) {
      p.roomId = newRoom;
      p.peer = conn.peer;
      broadcastSpace(conn.space, { type: 'space-peer-update', presence: p });
    }
  }
}

export function relay(conn: Connection, msg: ClientMessage & { to: PeerId }): void {
  if (!conn.room) return;
  const members = rooms.get(conn.room);
  const target = members?.get(msg.to);
  if (!target) return;

  switch (msg.type) {
    case 'offer':
      send(target.socket, { type: 'offer', from: conn.peer.id, sdp: msg.sdp });
      break;
    case 'answer':
      send(target.socket, { type: 'answer', from: conn.peer.id, sdp: msg.sdp });
      break;
    case 'ice-candidate':
      send(target.socket, { type: 'ice-candidate', from: conn.peer.id, candidate: msg.candidate });
      break;
    case 'relink':
      send(target.socket, { type: 'relink', from: conn.peer.id });
      break;
  }
}

export function handleDisconnect(conn: Connection): void {
  if (conn.room) {
    // Free the stage if this peer held it, so the room doesn't stay stuck in theater.
    clearSpotlightIfHeld(conn.room, conn.peer.id);
    const members = rooms.get(conn.room);
    if (members) {
      const prevMod = roomModeratorId(conn.room);
      members.delete(conn.peer.id);
      broadcast(conn.room, { type: 'peer-left', peerId: conn.peer.id });
      console.log(`[leave] ${conn.peer.displayName} (${conn.peer.id}) <- room "${conn.room}" (${members.size})`);
      if (members.size === 0) {
        rooms.delete(conn.room);
        spotlights.delete(conn.room);
        // Room locks are session-scoped: the lock dies with the room.
        roomLocks.delete(conn.room);
        clearRoomSoundboardState(conn.room);
      } else {
        // Moderator = longest-present; announce if the departure passed it on.
        syncRoomModerator(conn.room, prevMod);
      }
    }
  }

  // Keep the (possibly now-empty) map in place; teardown is deferred below so a
  // sole member reconnecting doesn't make the Space report as non-existent.
  const spaceConns = spaceConnections.get(conn.space);
  if (spaceConns) {
    spaceConns.delete(conn.peer.id);
  }

  const presenceMap = spacePresence.get(conn.space);
  if (presenceMap) {
    const p = presenceMap.get(conn.peer.userId);
    // Only if this exact connection's peer id matches, or a peer who already
    // rejoined on another socket gets ghosted offline.
    if (p && p.peer.id === conn.peer.id) {
      p.roomId = null;
      p.leftAt = Date.now();
      broadcastSpace(conn.space, { type: 'space-peer-update', presence: p });

      const timeouts = spaceTimeouts.get(conn.space) ?? new Map<string, ReturnType<typeof setTimeout>>();
      spaceTimeouts.set(conn.space, timeouts);
      const timer = setTimeout(() => {
        const currentP = presenceMap.get(conn.peer.userId);
        if (currentP && currentP.leftAt === p.leftAt) {
          presenceMap.delete(conn.peer.userId);
          broadcastSpace(conn.space, { type: 'space-peer-remove', userId: conn.peer.userId });
        }
      }, 10 * 60 * 1000);
      timeouts.set(conn.peer.userId, timer);
    }
  }

  // Deferred rather than immediate — a rejoin within the window cancels it.
  if (spaceConns && spaceConns.size === 0) {
    scheduleSpaceCleanup(conn.space);
  }
}
