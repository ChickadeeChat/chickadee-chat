import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  MAX_PEERS_HYBRID,
  OWNER_FIELDS,
  SERVER_CLOSE_CODES,
  SPACE_OWNER_FIELDS,
  evaluateRoomEntry,
  moveStatement,
  type ClientMessage,
  type OwnerFieldKey,
  type OwnerFieldRestore,
  type Peer,
  type PeerId,
  type Room,
  type RoomEntryDecision,
  type RoomId,
  type ServerMessage,
} from '@chickadee/shared';
import { countStat } from '../stats';
import { logTag } from '../logTag';
import {
  OWNER_FIELD_STORES,
  arrive,
  broadcast,
  depart,
  endRoomSession,
  evict,
  move,
  mutedSoundboardsIn,
  replayOf,
  roomChat,
  roomLocks,
  roomModeratorId,
  rooms,
  send,
  spaceChat,
  spaceBans,
  spaceLedgers,
  spaceConnections,
  spaceFallbacks,
  markMoved,
  movedMark,
  spaceSwitches,
  spaceOwners,
  ownerChainOf,
  recordedOwner,
  spaces,
  spaceRoomsRev,
  spotlights,
  syncRoomModerator,
  touchStickySpace,
  serverInfo,
  type Connection,
} from '../state';
import { admitJoin } from '../admission';
import { chainReaches, signedBy } from '../identity';
import { adoptSpaceSeed } from '../stickySpace';
import { clearSpotlightIfHeld } from './spotlight';

/** Closes any live connection already holding this userId: a reconnect on a
 *  half-open socket the server hasn't reaped yet. Its listeners stay: the close
 *  they see later releases its address slot, and finds it already disconnected.
 *  The close is final, because only a second live client of the same identity ever
 *  reads it (a client detaches its own replaced socket first), and one that
 *  reconnected would evict the other in turn, for good. */
function evictGhosts(spaceId: string, userId: string): void {
  const spaceConns = spaceConnections.get(spaceId);
  if (!spaceConns) return;
  const ghosts = [...spaceConns.values()].filter((conn) => conn.peer.userId === userId);
  for (const ghost of ghosts) {
    console.log(`[join-cleanup] closing ghost connection for user ${logTag(userId)} (${ghost.peer.id})`);
    endConnection(ghost, 'replaced');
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
    caps: msg.caps ?? [],
    hostFp: msg.hostFp ?? '',
  };
}

/**
 * Resurrect-from-the-joining-client, the room list, banner and accent
 * alike. Any joiner may seed these. A wrong banner or accent is a stale picture until
 * the owner re-sends. The owner is seeded too, because every member
 * persists it: left empty after a restart, the record goes to whoever claims first,
 * while seeded, a stock client can only restore the owner everyone recorded. Only a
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
function seedStickySpaceState(conn: Connection, msg: Extract<ClientMessage, { type: 'join' }>): void {
  const spaceId = conn.space;
  adoptSpaceSeed(spaceId, msg, conn);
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
    roomsRev: spaceRoomsRev.get(conn.space) ?? 0,
    spotlightHolderId: spotlight?.holderId ?? null,
    spotlightKind: spotlight?.kind ?? null,
    moderatorId: roomModeratorId(fullRoomId),
    mutedSoundboards: fullRoomId ? mutedSoundboardsIn(fullRoomId) : [],
    recentRoomChat: fullRoomId ? replayOf(roomChat.get(fullRoomId)) : [],
  };
}

/** A 'join' field is always welcomed (null when unheld); an 'owner-seed' one only when held, the stored value, null included. */
function ownerBoxesHeld<R extends OwnerFieldRestore>(spaceId: string, restore: R): Pick<Extract<ServerMessage, { type: 'welcome' }>, OwnerFieldKey<R>> {
  const out: Record<string, string | null> = {};
  for (const field of OWNER_FIELDS) {
    const row = SPACE_OWNER_FIELDS[field];
    const { map } = OWNER_FIELD_STORES[field];
    if (row.restore !== restore) continue;
    if (restore === 'join') out[row.key] = map.get(spaceId) ?? null;
    else if (map.has(spaceId)) out[row.key] = map.get(spaceId)!;
  }
  return out as Pick<Extract<ServerMessage, { type: 'welcome' }>, OwnerFieldKey<R>>;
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
    ...ownerChainOf(spaceId),
    ...ownerBoxesHeld(spaceId, 'join'),
    lockedRooms: [...roomLocks.keys()].filter((id) => id.startsWith(spacePrefix)).map((id) => id.slice(spacePrefix.length)),
    // From here on each field is omitted when the server holds no record: the
    // client saves a welcome before seeding from its record, so a post-restart
    // default would overwrite the very value a re-seed has to restore.
    ...(spaceBanList ? { bannedUsers: [...spaceBanList.entries()].map(([uid, nameBox]) => ({ userId: uid, nameBox })) } : {}),
    ...(spaceFallbacks.has(spaceId) ? { fallbackSignalingUrls: spaceFallbacks.get(spaceId)! } : {}),
    ...ownerBoxesHeld(spaceId, 'owner-seed'),
    ...(spaceSwitches.has(spaceId) ? { spaceSwitches: spaceSwitches.get(spaceId)! } : {}),
    // Always present, so a client knows this server takes ledgers even when it holds none.
    ledger: spaceLedgers.get(spaceId) ?? null,
    recentSpaceChat: replayOf(spaceChat.get(spaceId)),
    sealedRolls: true,
    spaceMove: true,
    rehome: true,
    carry: true,
    ...(serverInfo.sourceUrl ? { sourceUrl: serverInfo.sourceUrl } : {}),
  });
}

export function handleJoin(socket: WebSocket, msg: Extract<ClientMessage, { type: 'join' }>): Connection | null {
  const { spaceId, userId, room, rooms: joinRooms } = msg;
  // Every gate runs BEFORE evictGhosts: the cleanup closes any live connection holding this
  // userId, and a join that goes on to be refused must not cost that session its place.
  const refusal = admitJoin(msg);
  if (refusal) {
    if (refusal === 'at-capacity') socket.close(1013, 'server at capacity');
    else send(socket, refusal);
    return null;
  }

  evictGhosts(spaceId, userId);
  // A mover's saved list re-marks the Spaces it left, each on its owner's signature, and for a Space the server records
  // an owner of, only that owner's or one its hand-overs lead to. A mark already held is only refreshed, so a mover's
  // every join verifies nothing twice; the hand-overs are verified wherever a lookup relies on them.
  for (const mark of msg.movedFrom ?? []) {
    const head = recordedOwner(mark.spaceId);
    if (mark.spaceId === spaceId) continue;
    if (head && head.ownerId !== mark.ownerId && !(mark.ownerChain && chainReaches(mark.spaceId, head, mark.ownerChain, mark.ownerId))) continue;
    if (movedMark(mark.spaceId, mark.ownerId)?.sig === mark.sig || signedBy(mark.ownerId, moveStatement(mark.spaceId), mark.sig)) markMoved(mark);
  }

  const entry = room ? roomEntryFor(spaceId, room, userId, spaces.get(spaceId) ?? joinRooms) : 'ok';
  const admittedRoom = entry === 'ok' ? room : null;
  const fullRoomId = admittedRoom ? `${spaceId}:${admittedRoom}` : null;
  const members = fullRoomId ? (rooms.get(fullRoomId) ?? new Map<PeerId, Connection>()) : null;

  const peer = buildPeer(randomUUID(), msg);
  const conn: Connection = { socket, peer, space: spaceId, room: fullRoomId };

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

  seedStickySpaceState(conn, msg);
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
function exitRoom(conn: Connection, fullRoomId: RoomId, tag: string, dropped = false): void {
  clearSpotlightIfHeld(fullRoomId, conn.peer.id);
  const members = rooms.get(fullRoomId);
  if (!members) return;
  const prevMod = roomModeratorId(fullRoomId);
  members.delete(conn.peer.id);
  broadcast(fullRoomId, { type: 'peer-left', peerId: conn.peer.id, ...(dropped ? { dropped: true as const } : {}) });
  console.log(`[${tag}] ${logTag(conn.peer.userId)} (${conn.peer.id}) <- room ${logTag(fullRoomId)} (${members.size})`);
  if (members.size === 0) endRoomSession(conn.space, fullRoomId);
  else syncRoomModerator(fullRoomId, prevMod);
}

/** The member lands in no room, still in the Space. */
function landInNoRoom(conn: Connection, spaceRooms: Room[]): void {
  // The camera and share stay as the member's client last said: a client that leaves its room stops both and says
  // so, while one whose refused switch it already clicked past keeps them and never says them again.
  conn.room = null;
  // Empty peers, so the client tears its mesh down.
  send(conn.socket, { type: 'welcome', selfId: conn.peer.id, peers: [], rooms: spaceRooms, roomsRev: spaceRoomsRev.get(conn.space) ?? 0 });
  console.log(`[leave-room-complete] ${logTag(conn.peer.userId)} (${conn.peer.id}) -> no room`);
  move(conn, null);
}

/** The member leaves their room and stays in the Space. A deliberate leave gives up a place in the lock; endConnection keeps it. */
export function leaveRoom(conn: Connection, reason: 'left' | 'kicked' | 'room-deleted'): void {
  const room = conn.room;
  if (!room) return;
  if (reason !== 'left') send(conn.socket, { type: 'kicked', scope: 'room', room: room.slice(conn.space.length + 1), reason });
  roomLocks.get(room)?.delete(conn.peer.userId);
  exitRoom(conn, room, 'leave-room');
  landInNoRoom(conn, spaces.get(conn.space) ?? []);
}

export function handleJoinRoom(conn: Connection, newRoom: RoomId | null): void {
  const oldFullRoomId = conn.room;
  const newFullRoomId = newRoom ? `${conn.space}:${newRoom}` : null;
  if (oldFullRoomId === newFullRoomId) return;
  if (!newRoom) return leaveRoom(conn, 'left');

  const spaceRooms = spaces.get(conn.space) ?? [];

  if (oldFullRoomId) {
    roomLocks.get(oldFullRoomId)?.delete(conn.peer.userId);
    exitRoom(conn, oldFullRoomId, 'leave-room');
  }

  // The old room is already left, so a refused switch lands in no room rather
  // than back where it started.
  const entry = roomEntryFor(conn.space, newRoom, conn.peer.userId, spaceRooms);

  if (entry === 'ok') {
    const fullRoomId = `${conn.space}:${newRoom}`;
    const members = rooms.get(fullRoomId) ?? new Map<PeerId, Connection>();
    conn.room = fullRoomId;
    const existingPeers = [...members.values()].map((c) => c.peer);
    members.set(conn.peer.id, conn);
    rooms.set(fullRoomId, members);

    send(conn.socket, roomWelcome(conn, fullRoomId, existingPeers, spaceRooms));

    broadcast(fullRoomId, { type: 'peer-joined', peer: conn.peer }, conn.peer.id);
    countStat('roomJoins');
    console.log(`[join-room] ${logTag(conn.peer.userId)} (${conn.peer.id}) -> room ${logTag(fullRoomId)} (${members.size}/${MAX_PEERS_HYBRID})`);
    move(conn, newRoom);
  } else {
    send(conn.socket, { type: 'kicked', scope: 'room', room: newRoom, reason: entry });
    landInNoRoom(conn, spaceRooms);
  }
}

export function relay(conn: Connection, msg: ClientMessage & { to: PeerId }): void {
  if (!conn.room) return;
  const members = rooms.get(conn.room);
  const target = members?.get(msg.to);
  if (!target) return;

  switch (msg.type) {
    case 'offer':
    case 'answer':
    case 'ice-candidate': {
      const { to: _to, type, ...body } = msg;
      send(target.socket, { type, from: conn.peer.id, ...body } as ServerMessage);
      break;
    }
    case 'relink':
      countStat('relinks');
      send(target.socket, { type: 'relink', from: conn.peer.id });
      break;
  }
}

/** Runs once per connection: a socket can end through both 'error' and 'close', and a connection the server ended (ghost, kick, ban) has its own close come after. */
/** 'dropped': the socket died unclosed; 'replaced': a reconnect took its place. Both the room hears as a drop, so it can keep the member's links.
 *  'kicked' | 'banned': the server ends it now, off the roster and out of the lock, rather than when the close handshake lands. */
export function endConnection(conn: Connection, reason: 'closed' | 'dropped' | 'replaced' | 'kicked' | 'banned'): void {
  if (spaceConnections.get(conn.space)?.get(conn.peer.id) !== conn) return;
  if (reason === 'kicked' || reason === 'banned') {
    if (conn.room) roomLocks.get(conn.room)?.delete(conn.peer.userId);
    evict(conn.space, conn.peer.userId);
    send(conn.socket, { type: 'kicked', scope: 'space', spaceId: conn.space, reason });
    conn.socket.close(SERVER_CLOSE_CODES.moderated, reason);
  } else if (reason === 'replaced') conn.socket.close(SERVER_CLOSE_CODES.replaced, 'Connected from another device');
  const dropped = reason === 'dropped' || reason === 'replaced';
  if (conn.room) exitRoom(conn, conn.room, dropped ? 'drop' : 'leave', dropped);

  const spaceConns = spaceConnections.get(conn.space);
  spaceConns?.delete(conn.peer.id);
  if (spaceConns?.size === 0) {
    spaceConnections.delete(conn.space);
    touchStickySpace(conn.space);
  }

  depart(conn);
}

/** A member about to move the room's call to a higher-ranked host tells the room, so the others keep its link and follow at once. */
export function handleRehome(conn: Connection): void {
  broadcast(conn.room, { type: 'rehome', from: conn.peer.id }, conn.peer.id);
}
