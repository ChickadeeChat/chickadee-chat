import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  MAX_PEERS_HYBRID,
  evaluateRoomEntry,
  type ClientMessage,
  type Peer,
  type PeerId,
  type Room,
  type RoomEntryDecision,
  type RoomId,
  type ServerMessage,
} from '@chickadee/shared';
import { MAX_IDENTITIES_PER_SPACE, MAX_SPACE_MEMBERS, MAX_STICKY_SPACES } from '../config';
import { countStat } from '../stats';
import { logTag } from '../logTag';
import {
  arrive,
  broadcast,
  depart,
  endRoomSession,
  move,
  mutedSoundboardsIn,
  rememberBanner,
  rememberUiAccent,
  replayOf,
  roomChat,
  roomLocks,
  roomModeratorId,
  rooms,
  inLockGrace,
  rosterKnows,
  send,
  spaceBanners,
  spaceChat,
  spaceUiAccents,
  spaceBans,
  spaceConnections,
  spaceIdentities,
  spaceFallbacks,
  spaceNames,
  spaceMoved,
  spaceSwitches,
  switchOn,
  spaceOwners,
  spaces,
  spotlights,
  syncRoomModerator,
  hasStickyRoomFor,
  touchStickySpace,
  type Connection,
} from '../state';
import { evaluateIdentityClaim, evaluateJoinGate, evaluateSpaceCapacity, planLruEvictions } from '../logic';
import { clearSpotlightIfHeld } from './spotlight';

/**
 * The moved mark, ban list + space lock. A locked space still admits the owner
 * and anyone the presence roster knows (members and <10-min-offline reconnects),
 * and anyone at all within that window of the owner's seed restoring the lock.
 */
function admitToSpace(socket: WebSocket, spaceId: string, userId: string, isOwner: boolean): boolean {
  const gate = evaluateJoinGate({
    moved: spaceMoved.has(spaceId),
    isBanned: spaceBans.get(spaceId)?.has(userId) ?? false,
    spaceLocked: switchOn(spaceId, 'locked'),
    isOwner,
    knownToPresence: rosterKnows(spaceId, userId) || inLockGrace(spaceId),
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
    alreadyMember: memberUserIds.has(userId),
    cap: MAX_SPACE_MEMBERS,
  });
  if (verdict !== 'space-full') return true;
  console.warn(`[join] rejected: space ${logTag(spaceId)} at capacity (${memberUserIds.size}/${MAX_SPACE_MEMBERS})`);
  send(socket, { type: 'join-denied', spaceId, reason: 'space-full' });
  return false;
}

/** Refused like a server at capacity: a full sticky table must not evict a Space still in use. */
function admitStickySpace(socket: WebSocket, spaceId: string): boolean {
  if (hasStickyRoomFor(spaceId)) return true;
  countStat('rejectCapacity');
  console.warn(`[join] rejected: sticky Space table full (${MAX_STICKY_SPACES}), none idle past STICKY_IDLE_EVICT_MS`);
  socket.close(1013, 'server at capacity');
  return false;
}

/** Binds userId to its per-space token: adopt-if-absent, enforce-if-present. */
function claimIdentity(socket: WebSocket, spaceId: string, userId: string, presented: string | null): boolean {
  const identities = spaceIdentities.get(spaceId);
  const claim = evaluateIdentityClaim({ stored: identities?.get(userId), presented });
  if (claim.verdict === 'deny') {
    console.warn(`[join] rejected: identity conflict for user ${logTag(userId)} in space ${logTag(spaceId)}`);
    send(socket, { type: 'join-denied', spaceId, reason: 'identity-conflict' });
    return false;
  }
  if (claim.verdict === 'adopt') {
    const map = identities ?? new Map<string, string>();
    map.set(userId, claim.token);
    spaceIdentities.set(spaceId, map);
    // Unlike bans, this map grows with every distinct userId that has ever
    // joined, so a client cycling userIds could inflate one Space indefinitely.
    // Evicting a binding makes that userId claimable again, so the owner and
    // anyone connected are never evicted: otherwise a burst of throwaway joins
    // pushes them out and the next join under their userId takes their place.
    const owner = spaceOwners.get(spaceId);
    const live = new Set([...(spaceConnections.get(spaceId)?.values() ?? [])].map((c) => c.peer.userId));
    const evictable = (uid: string) => uid !== userId && uid !== owner && !live.has(uid);
    for (const stale of planLruEvictions(map.keys(), map.size, MAX_IDENTITIES_PER_SPACE, evictable)) {
      map.delete(stale);
    }
  } else if (identities) {
    // Refresh LRU recency, so the eviction above reaches dormant identities
    // rather than the earliest-bound ones.
    const token = identities.get(userId)!;
    identities.delete(userId);
    identities.set(userId, token);
  }
  return true;
}

/** Closes any live connection already holding this userId: a reconnect on a
 *  half-open socket the server hasn't reaped yet. Its listeners stay: the close
 *  they see later releases its address slot, and finds it already disconnected. */
function evictGhosts(spaceId: string, userId: string): void {
  const spaceConns = spaceConnections.get(spaceId);
  if (!spaceConns) return;
  const ghosts = [...spaceConns.values()].filter((conn) => conn.peer.userId === userId);
  for (const ghost of ghosts) {
    console.log(`[join-cleanup] closing ghost connection for user ${logTag(userId)} (${ghost.peer.id})`);
    ghost.socket.close();
    handleDisconnect(ghost);
  }
}

/**
 * Never refuses the Space itself: both callers land a refused peer in no room and
 * send the decision as its `kicked` reason, so a full or locked room can't end a
 * session the way the Space gates above do.
 */
function roomEntryFor(spaceId: string, room: string, userId: string, spaceRooms: readonly Room[]): RoomEntryDecision {
  const fullRoomId = `${spaceId}:${room}`;
  return evaluateRoomEntry({
    locked: roomLocks.has(fullRoomId),
    knownToLock: roomLocks.get(fullRoomId)?.has(userId) ?? false,
    isOwner: spaceOwners.get(spaceId) === userId,
    memberCount: rooms.get(fullRoomId)?.size ?? 0,
    room: spaceRooms.find((r) => r.id === room),
  });
}

function buildPeer(id: PeerId, msg: Extract<ClientMessage, { type: 'join' }>): Peer {
  return {
    id,
    userId: msg.userId,
    nameBox: msg.nameBox,
    muted: false,
    speaking: false,
    cameraOn: false,
    screenStreamId: null,
    deafened: false,
    statusBox: msg.statusBox,
    avatarBox: msg.avatarBox,
    voiceBox: msg.voiceBox,
    accentBox: msg.accentBox,
    wantsVideo: true,
    videoSubscriptions: [],
    soundboardBox: msg.soundboardBox,
    sharedFolder: msg.sharedFolder,
    whispersOff: msg.whispersOff,
    whisperKey: msg.whisperKey,
  };
}

/**
 * Resurrect-from-the-joining-client, the same discipline as the room-list seed.
 * Any joiner may seed these. A wrong banner or accent is a stale picture until
 * the owner re-sends. The owner is seeded too, because every member persists it:
 * left empty after a restart, the record goes to whoever claims first, while
 * seeded, a stock client can only restore the owner everyone recorded. Only a
 * NON-NULL value seeds (the join row leaves a null one off, and turns a junk one
 * into null): a joiner with no cached banner must not lock the map to
 * "no banner" ahead of the owner's rejoin, wiping a real one it never saw.
 *
 * Runs after the connection is registered in spaceConnections and before
 * `welcome` reads the banner back. That ordering is load-bearing: both LRUs
 * treat "no live connections" as evictable, so running it while the joiner is
 * still unregistered leaves the Space looking idle, and a full map whose older
 * entries are all live would evict the sticky state of the Space being joined.
 */
function seedStickySpaceState(spaceId: string, msg: Extract<ClientMessage, { type: 'join' }>, userId: string): void {
  if (!spaceOwners.has(spaceId) && msg.ownerId) spaceOwners.set(spaceId, msg.ownerId);
  if (!spaceBanners.has(spaceId) && msg.bannerBox != null) {
    rememberBanner(spaceId, { box: msg.bannerBox, setBy: userId });
  }
  if (!spaceUiAccents.has(spaceId) && msg.uiAccentBox != null) {
    rememberUiAccent(spaceId, msg.uiAccentBox);
  }
  // Demonstrably in use: refresh recency and evict a Space idle past STICKY_IDLE_EVICT_MS if over the cap.
  touchStickySpace(spaceId);
}

/**
 * What a welcome says about the room, for a join and a room switch alike: the
 * stage, the moderator, the muted soundboards and the room chat's catch-up, so a
 * mid-joiner inherits them.
 * Built after the joiner is in the room map, so a first joiner sees themselves
 * as moderator.
 */
function roomWelcome(conn: Connection, fullRoomId: RoomId | null, existingPeers: Peer[], spaceRooms: Room[]): Extract<ServerMessage, { type: 'welcome' }> {
  const spotlight = fullRoomId ? spotlights.get(fullRoomId) : undefined;
  return {
    type: 'welcome',
    selfId: conn.peer.id,
    peers: existingPeers,
    rooms: spaceRooms,
    spotlightHolderId: spotlight?.holderId ?? null,
    spotlightKind: spotlight?.kind ?? null,
    moderatorId: roomModeratorId(fullRoomId),
    mutedSoundboards: fullRoomId ? mutedSoundboardsIn(fullRoomId) : [],
    recentRoomChat: fullRoomId ? replayOf(roomChat.get(fullRoomId)) : [],
  };
}

/** The joiner persists the ban list, so a future owner can re-seed it after a
 *  server restart. */
function sendWelcome(
  conn: Connection,
  spaceId: string,
  fullRoomId: RoomId | null,
  existingPeers: Peer[],
  spaceRooms: Room[],
): void {
  const spaceBanList = spaceBans.get(spaceId);
  const spacePrefix = `${spaceId}:`;
  send(conn.socket, {
    ...roomWelcome(conn, fullRoomId, existingPeers, spaceRooms),
    ownerId: spaceOwners.get(spaceId) ?? null,
    bannerBox: spaceBanners.get(spaceId)?.box ?? null,
    uiAccentBox: spaceUiAccents.get(spaceId) ?? null,
    lockedRooms: [...roomLocks.keys()].filter((id) => id.startsWith(spacePrefix)).map((id) => id.slice(spacePrefix.length)),
    // From here on each field is omitted when the server holds no record: the
    // client saves a welcome before seeding from its record, so a post-restart
    // default would overwrite the very value the owner's seed has to restore.
    ...(spaceBanList ? { bannedUsers: [...spaceBanList.entries()].map(([uid, nameBox]) => ({ userId: uid, nameBox })) } : {}),
    ...(spaceFallbacks.has(spaceId) ? { fallbackSignalingUrls: spaceFallbacks.get(spaceId)! } : {}),
    ...(spaceNames.has(spaceId) ? { spaceNameBox: spaceNames.get(spaceId)! } : {}),
    ...(spaceSwitches.has(spaceId) ? { spaceSwitches: spaceSwitches.get(spaceId)! } : {}),
    recentSpaceChat: replayOf(spaceChat.get(spaceId)),
    sealedRolls: true,
    spaceMove: true,
  });
}

export function handleJoin(socket: WebSocket, msg: Extract<ClientMessage, { type: 'join' }>): Connection | null {
  const { spaceId, userId, room, rooms: joinRooms } = msg;
  const isOwner = spaceOwners.get(spaceId) === userId;

  // Every gate runs BEFORE evictGhosts, and that order is load-bearing rather
  // than incidental: the cleanup closes any live connection holding this userId,
  // so a gate running after it would let an impostor forcibly disconnect the real
  // user on every attempt even though the join itself goes on to be rejected.
  if (!admitToSpace(socket, spaceId, userId, isOwner)) return null;
  if (!admitSpaceCapacity(socket, spaceId, userId)) return null;
  if (!admitStickySpace(socket, spaceId)) return null;
  if (!claimIdentity(socket, spaceId, userId, msg.identityToken)) return null;

  evictGhosts(spaceId, userId);

  const entry = room ? roomEntryFor(spaceId, room, userId, spaces.get(spaceId) ?? joinRooms) : 'ok';
  const admittedRoom = entry === 'ok' ? room : null;
  const fullRoomId = admittedRoom ? `${spaceId}:${admittedRoom}` : null;
  const members = fullRoomId ? (rooms.get(fullRoomId) ?? new Map<PeerId, Connection>()) : null;

  const peer = buildPeer(randomUUID(), msg);
  const conn: Connection = { socket, peer, space: spaceId, room: fullRoomId };

  if (!spaces.has(spaceId) && joinRooms.length > 0) {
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

  seedStickySpaceState(spaceId, msg, peer.userId);
  sendWelcome(conn, spaceId, fullRoomId, existingPeers, spaceRooms);

  arrive(conn, admittedRoom);

  if (fullRoomId) {
    broadcast(fullRoomId, { type: 'peer-joined', peer }, peer.id);
    console.log(`[join] ${logTag(peer.userId)} (${peer.id}) p${msg.protocol} -> room ${logTag(fullRoomId)} (${members!.size}/${MAX_PEERS_HYBRID})`);
  } else {
    console.log(`[join] ${logTag(peer.userId)} (${peer.id}) p${msg.protocol} -> Space ${logTag(spaceId)} (no room)`);
  }
  if (room && entry !== 'ok') send(socket, { type: 'kicked', scope: 'room', room, reason: entry });

  return conn;
}

/**
 * Takes `conn` out of a room, however it goes: frees the stage it held (or the
 * room stays stuck in theater), tells the room, and passes the moderator on
 * (longest-present) or ends the emptied room.
 */
function exitRoom(conn: Connection, fullRoomId: RoomId, tag: string): void {
  clearSpotlightIfHeld(fullRoomId, conn.peer.id);
  const members = rooms.get(fullRoomId);
  if (!members) return;
  const prevMod = roomModeratorId(fullRoomId);
  members.delete(conn.peer.id);
  broadcast(fullRoomId, { type: 'peer-left', peerId: conn.peer.id });
  console.log(`[${tag}] ${logTag(conn.peer.userId)} (${conn.peer.id}) <- room ${logTag(fullRoomId)} (${members.size})`);
  if (members.size === 0) endRoomSession(conn.space, fullRoomId);
  else syncRoomModerator(fullRoomId, prevMod);
}

export function handleJoinRoom(conn: Connection, newRoom: RoomId | null): void {
  const oldFullRoomId = conn.room;
  const newFullRoomId = newRoom ? `${conn.space}:${newRoom}` : null;
  if (oldFullRoomId === newFullRoomId) return;

  const spaceRooms = spaces.get(conn.space) ?? [];

  if (oldFullRoomId) {
    // A deliberate leave gives up a place in the lock; handleDisconnect keeps it.
    roomLocks.get(oldFullRoomId)?.delete(conn.peer.userId);
    exitRoom(conn, oldFullRoomId, 'leave-room');
  }

  // The old room is already left, so a refused switch lands in no room rather
  // than back where it started.
  const entry = newRoom ? roomEntryFor(conn.space, newRoom, conn.peer.userId, spaceRooms) : 'ok';
  const admittedRoom = entry === 'ok' ? newRoom : null;

  if (admittedRoom) {
    const fullRoomId = `${conn.space}:${admittedRoom}`;
    const members = rooms.get(fullRoomId) ?? new Map<PeerId, Connection>();
    conn.room = fullRoomId;
    const existingPeers = [...members.values()].map((c) => c.peer);
    members.set(conn.peer.id, conn);
    rooms.set(fullRoomId, members);

    send(conn.socket, roomWelcome(conn, fullRoomId, existingPeers, spaceRooms));

    broadcast(fullRoomId, { type: 'peer-joined', peer: conn.peer }, conn.peer.id);
    countStat('roomJoins');
    console.log(`[join-room] ${logTag(conn.peer.userId)} (${conn.peer.id}) -> room ${logTag(fullRoomId)} (${members.size}/${MAX_PEERS_HYBRID})`);
  } else {
    if (newRoom && entry !== 'ok') send(conn.socket, { type: 'kicked', scope: 'room', room: newRoom, reason: entry });
    conn.room = null;
    conn.peer.cameraOn = false;
    conn.peer.screenStreamId = null;
    // Empty peers, so the client tears its mesh down.
    send(conn.socket, { type: 'welcome', selfId: conn.peer.id, peers: [], rooms: spaceRooms });
    console.log(`[leave-room-complete] ${logTag(conn.peer.userId)} (${conn.peer.id}) -> no room`);
  }

  move(conn, admittedRoom);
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
      countStat('relinks');
      send(target.socket, { type: 'relink', from: conn.peer.id });
      break;
  }
}

/** Runs once per connection: a socket can end through both 'error' and 'close', and an evicted ghost's close comes after its eviction. */
export function handleDisconnect(conn: Connection): void {
  if (spaceConnections.get(conn.space)?.get(conn.peer.id) !== conn) return;
  if (conn.room) exitRoom(conn, conn.room, 'leave');

  const spaceConns = spaceConnections.get(conn.space);
  spaceConns?.delete(conn.peer.id);
  if (spaceConns?.size === 0) {
    spaceConnections.delete(conn.space);
    touchStickySpace(conn.space);
  }

  depart(conn);
}
