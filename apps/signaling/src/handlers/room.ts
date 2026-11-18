import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  MAX_PEERS_HYBRID,
  SERVER_CLOSE_CODES,
  evaluateRoomEntry,
  isIdentityKey,
  moveStatement,
  ownerHead,
  type ClientMessage,
  type MovedMark,
  type OwnerLink,
  type Peer,
  type PeerId,
  type Room,
  type RoomEntryDecision,
  type RoomId,
  type ServerMessage,
} from '@chickadee/shared';
import { MAX_SPACE_MEMBERS, MAX_STICKY_SPACES } from '../config';
import { countStat } from '../stats';
import { logTag } from '../logTag';
import {
  arrive,
  broadcast,
  broadcastSpace,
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
  spaceLedgers,
  spaceConnections,
  spaceFallbacks,
  spaceNames,
  markMoved,
  movedMark,
  spaceMoved,
  spaceSwitches,
  switchOn,
  spaceOwners,
  spaceOwnerChains,
  ownerChainOf,
  recordOwner,
  recordedOwner,
  spaces,
  spaceRoomsRev,
  spotlights,
  syncRoomModerator,
  hasStickyRoomFor,
  touchStickySpace,
  serverInfo,
  type Connection,
} from '../state';
import { evaluateJoinGate, evaluateSpaceCapacity } from '../logic';
import { chainReaches, signedBy } from '../identity';
import { clearSpotlightIfHeld } from './spotlight';

/**
 * The moved mark, ban list + space lock. A locked space still admits the owner
 * and anyone the presence roster knows (members and <10-min-offline reconnects),
 * and anyone at all within that window of the owner's seed restoring the lock.
 * A mark counts under the owner the server records, else the one the join names,
 * since a restart leaves the old Space with no owner but its movers' marks.
 * A denial that removes the Space names its owner, which a client checks against its own record.
 */
function admitToSpace(socket: WebSocket, spaceId: string, userId: string, isOwner: boolean, join: Pick<Extract<ClientMessage, { type: 'join' }>, 'ownerId' | 'ownerChain'>): boolean {
  const owner = spaceOwners.get(spaceId);
  const mark = markFor(spaceId, recordedOwner(spaceId) ?? (isIdentityKey(join.ownerId) ? ownerHead(join.ownerId, join.ownerChain) : null));
  const gate = evaluateJoinGate({
    moved: mark !== undefined,
    isBanned: spaceBans.get(spaceId)?.has(userId) ?? false,
    spaceLocked: switchOn(spaceId, 'locked'),
    isOwner,
    knownToPresence: rosterKnows(spaceId, userId) || inLockGrace(spaceId),
  });
  if (gate === 'ok') return true;
  const named = gate === 'space-moved'
    ? { ownerId: mark!.ownerId, ...(mark!.ownerChain ? { ownerChain: mark!.ownerChain } : ownerChainOf(spaceId)), sig: mark!.sig }
    : gate === 'banned' && owner
      ? { ownerId: owner, ...ownerChainOf(spaceId) }
      : {};
  send(socket, { type: 'join-denied', spaceId, reason: gate, ...named });
  return false;
}

/**
 * The mark that moved a Space away from `from`: filed under that owner, or under one the mark's hand-overs lead to
 * from it, every link verified, since a member who missed a hand-over still names the owner before it.
 */
function markFor(spaceId: string, from: { ownerId: string; gen: number } | null): MovedMark | undefined {
  if (!from) return undefined;
  const filed = movedMark(spaceId, from.ownerId);
  if (filed) return filed;
  for (const mark of spaceMoved.values()) {
    if (mark.spaceId === spaceId && mark.ownerChain && chainReaches(spaceId, from, mark.ownerChain, mark.ownerId)) return mark;
  }
  return undefined;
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
    ghost.socket.close(SERVER_CLOSE_CODES.replaced, 'Connected from another device');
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
    caps: msg.caps ?? [],
    hostFp: msg.hostFp ?? '',
  };
}

/**
 * Seeds an unowned Space with a member's saved owner and the hand-overs that led to them (each link after the first
 * signed by the one before), or moves an owned one along the hand-overs it carries from the recorded owner on, telling
 * everyone else in the Space. So a member offline across a hand-over and a restart who joins first seeds the owner before
 * it, and the next member holding the newer chain moves it on, while a chain can never lead away from the recorded owner.
 */
export function adoptOwner(spaceId: string, ownerId: string | null | undefined, chain: readonly OwnerLink[], except?: Connection): void {
  const head = recordedOwner(spaceId);
  if (!head) {
    // Only an identity key can ever prove a join, so a saved owner from before identity keys seeds nobody.
    if (!isIdentityKey(ownerId)) return;
    if (chain.length > 0 && !(chain.at(-1)!.ownerId === ownerId && chainReaches(spaceId, chain[0]!, chain, ownerId))) return;
    recordOwner(spaceId, ownerId, chain);
    return;
  }
  const last = chain.at(-1);
  if (!last || last.gen <= head.gen || !chainReaches(spaceId, head, chain, last.ownerId)) return;
  recordOwner(spaceId, last.ownerId, [...(spaceOwnerChains.get(spaceId) ?? []), ...chain.filter((link) => link.gen > head.gen)]);
  broadcastSpace(spaceId, { type: 'owner-state', spaceId, ownerId: last.ownerId, ...ownerChainOf(spaceId) }, except);
}

/** Adopt-if-absent, and only a non-null box. */
export function adoptSpaceBoxes(spaceId: string, bannerBox: string | null | undefined, uiAccentBox: string | null | undefined, setBy: string): void {
  if (!spaceBanners.has(spaceId) && bannerBox != null) rememberBanner(spaceId, { box: bannerBox, setBy });
  if (!spaceUiAccents.has(spaceId) && uiAccentBox != null) rememberUiAccent(spaceId, uiAccentBox);
}

/**
 * Resurrect-from-the-joining-client, the same discipline as the room-list seed.
 * Any joiner may seed these. A wrong banner or accent is a stale picture until
 * the owner re-sends. The owner is seeded too, by `adoptOwner`, because every member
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
  const userId = conn.peer.userId;
  adoptOwner(spaceId, msg.ownerId, msg.ownerChain ?? [], conn);
  adoptSpaceBoxes(spaceId, msg.bannerBox, msg.uiAccentBox, userId);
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
    // Always present, so a client knows this server takes ledgers even when it holds none.
    ledger: spaceLedgers.get(spaceId) ?? null,
    recentSpaceChat: replayOf(spaceChat.get(spaceId)),
    sealedRolls: true,
    spaceMove: true,
    rehome: true,
    ...(serverInfo.sourceUrl ? { sourceUrl: serverInfo.sourceUrl } : {}),
  });
}

export function handleJoin(socket: WebSocket, msg: Extract<ClientMessage, { type: 'join' }>): Connection | null {
  const { spaceId, userId, room, rooms: joinRooms } = msg;
  const isOwner = spaceOwners.get(spaceId) === userId;

  // Every gate runs BEFORE evictGhosts: the cleanup closes any live connection holding this
  // userId, and a join that goes on to be refused must not cost that session its place.
  if (!admitToSpace(socket, spaceId, userId, isOwner, msg)) return null;
  if (!admitSpaceCapacity(socket, spaceId, userId)) return null;
  if (!admitStickySpace(socket, spaceId)) return null;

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
    // The camera and share stay as the member's client last said: a client that leaves its room stops both and says
    // so, while one whose refused switch it already clicked past keeps them and never says them again.
    conn.room = null;
    // Empty peers, so the client tears its mesh down.
    send(conn.socket, { type: 'welcome', selfId: conn.peer.id, peers: [], rooms: spaceRooms, roomsRev: spaceRoomsRev.get(conn.space) ?? 0 });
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

/** A member about to move the room's call to a higher-ranked host tells the room, so the others keep its link and follow at once. */
export function handleRehome(conn: Connection): void {
  broadcast(conn.room, { type: 'rehome', from: conn.peer.id }, conn.peer.id);
}
