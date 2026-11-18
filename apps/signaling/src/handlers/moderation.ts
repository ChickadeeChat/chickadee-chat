import { MAX_PERSON_LIST, SERVER_CLOSE_CODES, SPACE_SWITCHES, SPACE_SWITCH_NAMES, canModerate, ledgerAbove, ledgerStatement, moveStatement, ownerStatement, type BannedUser, type ClientMessage, type ModAction, type RoomId, type SpaceLedger, type SpaceSwitch } from '@chickadee/shared';
import {
  broadcast,
  broadcastSpace,
  ROSTER_EXPIRY_MS,
  evict,
  presenceOf,
  roomLocks,
  roomModeratorId,
  rooms,
  send,
  soundboardMutes,
  spaceBans,
  spaceConnections,
  spaceFallbacks,
  spaceLedgers,
  spaceLockGrace,
  markMoved,
  movedMark,
  spaceNames,
  spaceOwners,
  spaceOwnerChains,
  ownerChainOf,
  recordOwner,
  recordedOwner,
  spaceChat,
  spaces,
  writeRoomList,
  spaceSwitches,
  type Connection,
} from '../state';
import { signedBy } from '../identity';
import { logTag } from '../logTag';
import { handleJoinRoom } from './room';
import { composeBackups } from './hosts';

/**
 * Every entry point opens with the pure `canModerate` matrix and is a silent
 * no-op on deny: a deterrent for a friends app, not a security boundary.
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

/** The target may be offline. A room lock names its room instead of a target. */
function authorityCtx(conn: Connection, targetUserId: string, room?: string) {
  const target = targetUserId ? findConnByUserId(conn.space, targetUserId) : null;
  return {
    target,
    ctx: {
      isOwner: spaceOwners.get(conn.space) === conn.peer.userId,
      isModerator: conn.room != null && roomModeratorId(conn.room) === conn.peer.id,
      inActorRoom: conn.room != null && (room ?? target?.room) === conn.room,
      targetIsOwner: targetUserId !== '' && spaceOwners.get(conn.space) === targetUserId,
      targetIsSelf: targetUserId === conn.peer.userId,
    },
  };
}

function allowed(conn: Connection, action: ModAction, targetUserId: string, room?: string): { target: Connection | null } | null {
  const { target, ctx } = authorityCtx(conn, targetUserId, room);
  return canModerate(action, ctx) ? { target } : null;
}

/** Strips the `spaceId:` prefix from a composite room key. */
function bareRoomId(spaceId: string, fullRoomId: string): string {
  return fullRoomId.slice(spaceId.length + 1);
}

function banListOf(spaceId: string): BannedUser[] {
  const bans = spaceBans.get(spaceId);
  if (!bans) return [];
  return [...bans.entries()].map(([userId, nameBox]) => ({ userId, nameBox }));
}

/** A normal close: the socket's own 'close' runs handleDisconnect's full cleanup. */
function closeModerated(target: Connection, reason: 'kicked' | 'banned'): void {
  // A deliberate exit like a room kick, which handleDisconnect would read as a blip.
  if (target.room) roomLocks.get(target.room)?.delete(target.peer.userId);
  send(target.socket, { type: 'kicked', scope: 'space', spaceId: target.space, reason });
  target.socket.close(SERVER_CLOSE_CODES.moderated, reason);
}

/**
 * Evicted BEFORE closing so handleDisconnect (fired by the close) finds no
 * roster entry and doesn't re-broadcast them as "offline".
 */
function expelBanned(spaceId: string, userId: string): void {
  evict(spaceId, userId);
  for (const c of [...(spaceConnections.get(spaceId)?.values() ?? [])]) {
    if (c.peer.userId === userId) closeModerated(c, 'banned');
  }
}

export function handleKickUser(conn: Connection, userId: string, scope: 'room' | 'space'): void {
  const grant = allowed(conn, scope === 'room' ? 'kick-room' : 'kick-space', userId);
  if (!grant || !grant.target) return;
  const target = grant.target;

  if (scope === 'room') {
    if (!target.room) return;
    send(target.socket, { type: 'kicked', scope: 'room', room: bareRoomId(conn.space, target.room), reason: 'kicked' });
    // The existing lobby-return path, so the leave re-derives the moderator like
    // any other departure.
    handleJoinRoom(target, null);
    console.log(`[kick-room] ${logTag(conn.peer.userId)} kicked ${logTag(target.peer.userId)} from their room`);
  } else {
    // Off the roster like a ban, so a locked Space treats them as the newcomer it blocks.
    evict(conn.space, userId);
    closeModerated(target, 'kicked');
    console.log(`[kick-space] ${logTag(conn.peer.userId)} kicked ${logTag(target.peer.userId)} from space ${logTag(conn.space)}`);
  }
}

export function handleBanUser(conn: Connection, userId: string): void {
  const grant = allowed(conn, 'ban', userId);
  if (!grant) return;
  const spaceId = conn.space;
  const bans = spaceBans.get(spaceId) ?? new Map<string, string>();
  // Every client and seed cuts the list to MAX_PERSON_LIST, so a longer one would never round-trip.
  if (bans.size >= MAX_PERSON_LIST && !bans.has(userId)) return;

  // Capture the best sealed name we have before the target vanishes.
  const nameBox = grant.target?.peer.nameBox ?? presenceOf(spaceId, userId)?.peer.nameBox ?? '';
  bans.set(userId, nameBox);
  spaceBans.set(spaceId, bans);

  expelBanned(spaceId, userId);

  broadcastSpace(spaceId, { type: 'ban-state', spaceId, bannedUsers: banListOf(spaceId) });
  console.log(`[ban] ${logTag(conn.peer.userId)} banned user ${logTag(userId)} from space ${logTag(spaceId)}`);
}

export function handleUnbanUser(conn: Connection, userId: string): void {
  if (!allowed(conn, 'unban', userId)) return;
  const bans = spaceBans.get(conn.space);
  if (!bans?.delete(userId)) return;
  broadcastSpace(conn.space, { type: 'ban-state', spaceId: conn.space, bannedUsers: banListOf(conn.space) });
  console.log(`[unban] ${logTag(conn.peer.userId)} unbanned user ${logTag(userId)} in space ${logTag(conn.space)}`);
}

export function handleSetRoomLock(conn: Connection, bare: RoomId, locked: boolean): void {
  const fullRoomId = `${conn.space}:${bare}`;
  if (!allowed(conn, 'lock-room', '', fullRoomId)) return;
  // Only an ACTIVE room session can be locked: locks are cleared when a room
  // empties, so locking an empty one creates a lock nothing clears.
  const members = rooms.get(fullRoomId);
  if (!members) return;

  const changed = locked ? !roomLocks.has(fullRoomId) : roomLocks.delete(fullRoomId);
  if (!changed) return;
  // Only on the change: re-snapshotting on a repeated lock would drop anyone mid-reconnect.
  if (locked) roomLocks.set(fullRoomId, new Set([...members.values()].map((c) => c.peer.userId)));
  broadcastSpace(conn.space, { type: 'room-lock-state', spaceId: conn.space, room: bare, locked });
  console.log(`[room-lock] ${logTag(conn.peer.userId)} ${locked ? 'locked' : 'unlocked'} room ${logTag(fullRoomId)}`);
}

/**
 * Unlike every other command here, a deny is silent but a GRANT is announced to
 * the room rather than only enforced at the relay: the target plays its own
 * clips optimistically, so a silent drop would leave them hearing themselves and
 * reaching nobody. Broadcast room-only, since nothing outside the room renders it.
 */
export function handleSetSoundboardMute(conn: Connection, targetUserId: string, muted: boolean): void {
  const grant = allowed(conn, 'mute-soundboard', targetUserId);
  if (!grant) return;
  // Scoped to the TARGET's room, never the actor's. They are the same room for a
  // moderator (the matrix confines them to it), but an owner may act across
  // rooms, and keying on theirs would file the mute against a room the target is
  // not in: a no-op that still reported success. Also rules out a target who is
  // offline or in the lobby, where there is no soundboard to mute.
  const room = grant.target?.room;
  if (!room) return;

  const key = `${room}:${targetUserId}`;
  const changed = muted ? !soundboardMutes.has(key) : soundboardMutes.delete(key);
  if (muted) soundboardMutes.add(key);
  if (!changed) return;
  broadcast(room, { type: 'soundboard-mute-state', room: bareRoomId(conn.space, room), userId: targetUserId, muted });
  console.log(`[soundboard-mute] ${logTag(conn.peer.userId)} ${muted ? 'muted' : 'unmuted'} user ${logTag(targetUserId)} in room ${logTag(room)}`);
}

/** What a Space switch does beyond being recorded. */
const SWITCH_EFFECTS: Partial<Record<SpaceSwitch, (spaceId: string, on: boolean) => void>> = {
  // Switching back on must not replay what was said before it went off.
  spaceChatOff: (spaceId, off) => {
    if (off) spaceChat.delete(spaceId);
  },
};

function recordSwitch(spaceId: string, name: SpaceSwitch, on: boolean): void {
  spaceSwitches.set(spaceId, { ...spaceSwitches.get(spaceId), [name]: on });
  SWITCH_EFFECTS[name]?.(spaceId, on);
}

/** Every member persists the switch, so the owner can re-seed it after a restart. */
export function handleSetSpaceSwitch(conn: Connection, name: SpaceSwitch, on: boolean): void {
  if (!allowed(conn, SPACE_SWITCHES[name], '')) return;
  if (spaceSwitches.get(conn.space)?.[name] === on) return;
  if (name === 'locked') spaceLockGrace.delete(conn.space);
  recordSwitch(conn.space, name, on);
  broadcastSpace(conn.space, { type: 'space-switch-state', spaceId: conn.space, name, on });
  console.log(`[space-switch] ${logTag(conn.peer.userId)} set ${name} ${on ? 'on' : 'off'} in space ${logTag(conn.space)}`);
}

/**
 * Broadcast space-wide so every member persists a local copy: the point is that
 * the list is already on disk when the primary is unreachable, and it obviously
 * cannot be fetched from that server at that moment.
 */
export function handleSetSpaceFallbacks(conn: Connection, next: string[]): void {
  if (!allowed(conn, 'set-fallbacks', '')) return;
  // A Space with granted hosts has one writer for its backup list: the composition of their own addresses.
  if (spaceLedgers.get(conn.space)?.hosts.length) return;
  const current = spaceFallbacks.get(conn.space);
  // The owner's client re-sends on reconnect, so an unchanged list must not fan
  // out to the whole Space for nothing.
  if (current && current.length === next.length && current.every((u, i) => u === next[i])) return;
  spaceFallbacks.set(conn.space, next);
  broadcastSpace(conn.space, { type: 'space-fallbacks-state', spaceId: conn.space, urls: next });
  console.log(`[space-fallbacks] ${logTag(conn.peer.userId)} set ${next.length} backup server(s) for space ${logTag(conn.space)}`);
}

/** Signed for the next generation by the owner handing on, so every member can follow it from the owner they hold. */
export function handleTransferOwnership(conn: Connection, userId: string, sig: string): void {
  if (userId === conn.peer.userId) return;
  if (!allowed(conn, 'transfer', '')) return;
  // An absent (or mistyped) userId would strand the Space with an unreachable owner.
  if (!findConnByUserId(conn.space, userId)) return;
  const gen = recordedOwner(conn.space)!.gen + 1;
  if (!signedBy(conn.peer.userId, ownerStatement(conn.space, gen, userId), sig)) return;
  recordOwner(conn.space, userId, [...(spaceOwnerChains.get(conn.space) ?? []), { gen, ownerId: userId, sig }]);
  broadcastSpace(conn.space, { type: 'owner-state', spaceId: conn.space, ownerId: userId, ...ownerChainOf(conn.space) });
  // Unstamped is owner-managed: a former owner keeps no say over rooms made with the owner's hand.
  const list = spaces.get(conn.space);
  if (list?.some((r) => r.createdBy === conn.peer.userId)) {
    const next = list.map(({ createdBy, ...r }) => (createdBy && createdBy !== conn.peer.userId ? { ...r, createdBy } : r));
    broadcastSpace(conn.space, { type: 'rooms-updated', spaceId: conn.space, rooms: next, rev: writeRoomList(conn.space, next) });
  }
  console.log(`[transfer-ownership] space ${logTag(conn.space)} owner -> user ${logTag(userId)}`);
}

/**
 * Each other session gets its own wrapped key alone, as on a whisper, and the owner's signature, which is all a member
 * acts on. The Space then refuses every join: whoever was offline needs the new code from a member.
 */
export function handleMoveSpace(conn: Connection, msg: Extract<ClientMessage, { type: 'move-space' }>): void {
  const ownerId = conn.peer.userId;
  if (movedMark(conn.space, ownerId) || !allowed(conn, 'move-space', '') || !signedBy(ownerId, moveStatement(conn.space), msg.sig)) return;
  const out = { type: 'space-moved' as const, from: conn.peer.id, userId: ownerId, mid: msg.mid, box: msg.box, sig: msg.sig };
  let told = 0;
  for (const target of spaceConnections.get(conn.space)?.values() ?? []) {
    const key = msg.keys[target.peer.id];
    if (target === conn || key === undefined) continue;
    send(target.socket, { ...out, keys: { [target.peer.id]: key } });
    told++;
  }
  markMoved({ spaceId: conn.space, ownerId, sig: msg.sig, ...ownerChainOf(conn.space) });
  console.log(`[move-space] space ${logTag(conn.space)} moved by its owner, ${told} session(s) told`);
}

/**
 * Apply-if-absent, part by part: owners, bans and switches are sticky and only
 * vanish together on a full server restart, so "no record" precisely identifies
 * the restart case, and duplicate or late seeds are harmless no-ops. Only a
 * part off its default is broadcast, since members already assume the default.
 */
export function handleSeedModeration(conn: Connection, msg: Extract<ClientMessage, { type: 'seed-moderation' }>): void {
  if (spaceOwners.get(conn.space) !== conn.peer.userId) return;
  adoptModerationSeed(conn.space, msg);
}

export function adoptModerationSeed(spaceId: string, parts: Pick<Extract<ClientMessage, { type: 'seed-moderation' }>, 'bannedUsers' | 'switches' | 'fallbackUrls' | 'spaceNameBox'>): void {
  const adopted: string[] = [];
  if (!spaceBans.has(spaceId)) {
    spaceBans.set(spaceId, new Map(parts.bannedUsers.map((b) => [b.userId, b.nameBox])));
    // Whoever got back in before the owner re-seeded is out, as on a live ban.
    for (const b of parts.bannedUsers) expelBanned(spaceId, b.userId);
    if (parts.bannedUsers.length > 0) broadcastSpace(spaceId, { type: 'ban-state', spaceId, bannedUsers: parts.bannedUsers });
    adopted.push('bans');
  }
  for (const name of SPACE_SWITCH_NAMES) {
    if (spaceSwitches.get(spaceId)?.[name] !== undefined) continue;
    const on = parts.switches[name] ?? false;
    recordSwitch(spaceId, name, on);
    // The same window the roster keeps a reconnect for, since a restart emptied the roster.
    if (name === 'locked' && on) spaceLockGrace.set(spaceId, Date.now() + ROSTER_EXPIRY_MS);
    if (on) broadcastSpace(spaceId, { type: 'space-switch-state', spaceId, name, on });
    adopted.push(name);
  }
  if (!spaceFallbacks.has(spaceId)) {
    spaceFallbacks.set(spaceId, parts.fallbackUrls);
    if (parts.fallbackUrls.length > 0) broadcastSpace(spaceId, { type: 'space-fallbacks-state', spaceId, urls: parts.fallbackUrls });
    adopted.push('fallbacks');
  }
  // Owner-only, unlike the banner's any-joiner reseed: the owner set the name,
  // so the owner's copy is the one that cannot be a joiner's placeholder.
  if (!spaceNames.has(spaceId) && parts.spaceNameBox) {
    spaceNames.set(spaceId, parts.spaceNameBox);
    broadcastSpace(spaceId, { type: 'space-renamed', spaceId, box: parts.spaceNameBox });
    adopted.push('name');
  }
  if (adopted.length > 0) {
    console.log(`[seed-moderation] space ${logTag(spaceId)} restored ${adopted.join(', ')} from owner's persisted copy`);
  }
}

/**
 * Adopts the owner's ledger only when the owner this server records signed it at their generation and it is above the
 * one held, then applies it through the live commands' effects. `live` is the owner's own write, which ends a restored
 * lock's grace; a member's re-seed that turns the lock on opens one, as the owner's seed does after a restart.
 */
export function adoptLedger(spaceId: string, ledger: SpaceLedger, live: boolean): boolean {
  const head = recordedOwner(spaceId);
  if (!head || head.gen !== ledger.gen || !ledgerAbove(ledger, spaceLedgers.get(spaceId))) return false;
  if (!signedBy(head.ownerId, ledgerStatement(spaceId, ledger), ledger.sig)) return false;
  spaceLedgers.set(spaceId, ledger);

  const before = spaceBans.get(spaceId);
  const bans = new Map(ledger.bans.map((b) => [b.userId, b.nameBox]));
  spaceBans.set(spaceId, bans);
  for (const userId of bans.keys()) if (!before?.has(userId)) expelBanned(spaceId, userId);
  // As with the owner's seed, only a change off the default every member assumes is broadcast.
  if ((before?.size ?? 0) !== bans.size || [...bans].some(([userId, nameBox]) => before?.get(userId) !== nameBox)) {
    broadcastSpace(spaceId, { type: 'ban-state', spaceId, bannedUsers: ledger.bans });
  }

  for (const name of SPACE_SWITCH_NAMES) {
    const on = ledger.switches[name];
    const held = spaceSwitches.get(spaceId)?.[name];
    if (on === undefined || held === on) continue;
    if (name === 'locked') {
      if (on && !live) spaceLockGrace.set(spaceId, Date.now() + ROSTER_EXPIRY_MS);
      else spaceLockGrace.delete(spaceId);
    }
    recordSwitch(spaceId, name, on);
    if (on || held !== undefined) broadcastSpace(spaceId, { type: 'space-switch-state', spaceId, name, on });
  }

  composeBackups(spaceId);
  broadcastSpace(spaceId, { type: 'ledger-state', spaceId, ledger });
  console.log(`[ledger] space ${logTag(spaceId)} adopted gen ${ledger.gen} rev ${ledger.rev}${live ? '' : ' (re-seeded)'}`);
  return true;
}

/** Only the recorded owner writes live; anyone else delivering the same ledger is a re-seed. */
export function handleSetLedger(conn: Connection, ledger: SpaceLedger): void {
  if (spaceOwners.get(conn.space) !== conn.peer.userId) return;
  adoptLedger(conn.space, ledger, true);
}

/** Any member may carry the owner's ledger to a server holding an older one, or none: the signature is the authority. */
export function handleSeedLedger(conn: Connection, ledger: SpaceLedger): void {
  adoptLedger(conn.space, ledger, false);
}
