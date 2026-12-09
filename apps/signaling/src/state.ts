import type { WebSocket } from 'ws';
import { CHAT_REPLAY_MAX, MAX_OWNER_CHAIN, ROLL_POLICY, SOURCE_URL, ownerHead, pruneRateStates, takeToken, type ChatReplay, type LineReplay, type MovedMark, type OwnerLink, type Peer, type PeerId, type RateState, type RollReplay, type Room, type RoomFeature, type RoomId, type ServerMessage, type SpaceLedger, type SpaceOwnerField, type SpacePresence, type SpaceSwitch, type SpaceSwitches } from '@chickadee/shared';
import { MAX_BUFFERED_BYTES, MAX_CONNECTIONS, MAX_IDENTITIES_PER_SPACE, MAX_STICKY_BANNERS, MAX_STICKY_SPACE_CHATS, MAX_STICKY_SPACES, STICKY_IDLE_EVICT_MS } from './config';
import { bumpRateWindow, planLruEvictions, type RateWindow } from './logic';
import { logTag } from './logTag';

export interface Connection {
  socket: WebSocket;
  peer: Peer;
  space: string;
  room: RoomId | null;
  /**
   * Soundboard-trigger rate window. Lives on the connection rather than in
   * `guards` because every trigger is post-join, so a Connection always exists:
   * the guards WeakMap is keyed on the socket precisely because the socket-wide
   * limit also has to cover pre-join messages.
   */
  soundboardRate?: RateWindow;
  /** Its own window, so a user who just spent the trigger budget can still stop what it played. */
  soundboardStopRate?: RateWindow;
  /** Shared-folder requests and notices, on the same terms as `soundboardRate`. */
  sharedFolderRate?: RateWindow;
  /** Chat lines, reactions and whispers, one window for all three, on the same terms. */
  chatRate?: RateWindow;
  fileOfferRate?: RateWindow;
  spaceMirrors?: Deferral;
  roomSwitches?: Deferral;
  /** Set by a kick or ban's close, so its `peer-left` is never `dropped`, even if the socket then dies unclosed. */
  moderated?: true;
}

/** A per-connection window whose overflow waits: `later` is the newest deferred call, run by `timer`. */
export interface Deferral {
  rate?: RateWindow;
  timer?: ReturnType<typeof setTimeout>;
  later?: () => void;
}

/** Set once by startSignalingServer, since handlers do not receive the config; '' sends no source address. */
export const serverInfo = { sourceUrl: SOURCE_URL as string, backup: (_spaceId: string): boolean => false, changed: (_spaceId: string): void => {} };

/** room id -> (peer id -> connection). In-memory only; restart clears all state. */
export const rooms = new Map<RoomId, Map<PeerId, Connection>>();

/**
 * composite room id -> the single "stage" holder. Server-arbitrated so two
 * claimants can't both win (a losing claim is refused to the claimant alone).
 */
export const spotlights = new Map<RoomId, { holderId: PeerId; kind: 'screen' | 'camera' }>();

/**
 * The SPACE maps below are sticky: deliberately NOT cleared when the last
 * connection leaves, since a Space emptying overnight is routine and must not
 * reset ownership or bans. Only a full server restart clears
 * them, which leaves a first-claim-wins window right afterwards. Each map's own
 * comment records only what is specific to it.
 */

/**
 * space id -> owning member's stable userId. No take-over mechanic exists, unlike
 * spotlight. After a restart the first joiner's saved copy restores it, and a
 * later joiner's newer signed hand-overs move it on (`adoptSpaceSeed`), so the window
 * above reaches ownership only when nobody who connects knew the owner.
 */
export const spaceOwners = new Map<string, string>();

/** space id -> the hand-overs that led to its owner, the newest MAX_OWNER_CHAIN; absent at generation 0. */
export const spaceOwnerChains = new Map<string, OwnerLink[]>();

/** The recorded owner and its generation, or null for an unowned Space. */
export function recordedOwner(spaceId: string): { ownerId: string; gen: number } | null {
  const ownerId = spaceOwners.get(spaceId);
  return ownerId ? ownerHead(ownerId, spaceOwnerChains.get(spaceId)) : null;
}

/** Records an owner with the links that led to them, so the two never disagree. */
export function recordOwner(spaceId: string, ownerId: string, chain: readonly OwnerLink[]): void {
  spaceOwners.set(spaceId, ownerId);
  if (chain.length > 0) spaceOwnerChains.set(spaceId, chain.slice(-MAX_OWNER_CHAIN));
  else spaceOwnerChains.delete(spaceId);
  serverInfo.changed(spaceId);
}

/** What a message naming the owner carries beside it. */
export function ownerChainOf(spaceId: string): { ownerChain?: OwnerLink[] } {
  const chain = spaceOwnerChains.get(spaceId);
  return chain ? { ownerChain: chain } : {};
}

/**
 * space id -> the Space's current sealed banner. Write through
 * `rememberBanner`, never `.set`: a banner is up to 400 KB and this map outlives
 * the Space's occupancy, so it carries its own tighter LRU cap.
 */
export const spaceBanners = new Map<string, string | null>();

/** space id -> the Space's sealed custom UI accent color, or null. */
export const spaceUiAccents = new Map<string, string | null>();

/** space id -> the owner's sealed pinned note, or null once removed. */
export const spaceNotes = new Map<string, string | null>();

/**
 * space id -> the Space's sealed display name. Sticky because a rename reaches only the
 * sockets open at that instant: without a record here, a member offline at the
 * time has nothing to re-sync from and keeps the old name forever.
 */
export const spaceNames = new Map<string, string | null>();

/** space id -> banned userId -> their sealed name box at ban time. The owner's client re-seeds it after a restart. */
export const spaceBans = new Map<string, Map<string, string>>();

/** space id -> the owner's signed ledger, replaced only by a higher one; its bans and switches are applied into the maps beside it. */
export const spaceLedgers = new Map<string, SpaceLedger>();

/**
 * space id -> the owner's Space switches. A switch absent from the record is
 * "no record" (post-restart), which must stay distinguishable from a recorded
 * off, or the apply-if-absent seed rule can't tell the two apart.
 */
export const spaceSwitches = new Map<string, SpaceSwitches>();

export function switchOn(spaceId: string, name: SpaceSwitch): boolean {
  return spaceSwitches.get(spaceId)?.[name] === true;
}

/** A relayed chat line or roll as a catch-up buffer holds it; `at` is this server's clock. */
export type ChatEntry = (Omit<LineReplay, 'ago'> | Omit<RollReplay, 'ago'>) & { at: number };

/**
 * space id -> the Space chat's last CHAT_REPLAY_MAX lines. Write through
 * `rememberSpaceChat`: sticky so a line posted to an empty Space still reaches
 * whoever arrives next, which is why it carries its own LRU cap like banners.
 */
export const spaceChat = new Map<string, ChatEntry[]>();

/**
 * space id -> backup signaling URLs. Mirrored to every member rather than held
 * only here: the list cannot be delivered through the server it exists to
 * replace, so it has to be on each client's disk BEFORE the outage it is for.
 */
export const spaceFallbacks = new Map<string, string[]>();

/** space id -> a granted host's userId -> the addresses it last published, signed, with the highest `seq` kept. */
export const spaceHostAddresses = new Map<string, Map<string, { fp: string; seq: number; urls: string[] }>>();

/**
 * space id -> Room[] list. Sticky like the name, because a room's saved settings
 * live on it: a joiner's local copy seeds it only when there is no record, so a
 * stale copy can win only after a restart.
 */
export const spaces = new Map<string, Room[]>();

/** space id -> how many times the server has written its room list; a write built on an older count is refused. */
export const spaceRoomsRev = new Map<string, number>();

/** Replaces a Space's room list and counts the write, returning the new revision. */
export function writeRoomList(spaceId: string, list: Room[]): number {
  const rev = (spaceRoomsRev.get(spaceId) ?? 0) + 1;
  seedRoomList(spaceId, list);
  spaceRoomsRev.set(spaceId, rev);
  return rev;
}

/** Sets a Space's room list without counting a revision: a seed from a join or the host, not a write a client built on a revision. */
export function seedRoomList(spaceId: string, list: Room[]): void {
  spaces.set(spaceId, list);
  serverInfo.changed(spaceId);
}

// These writers tell the host whether or not anyone is connected: a write with nobody there still changes the host's record.
export function writeLedger(spaceId: string, ledger: SpaceLedger): void {
  spaceLedgers.set(spaceId, ledger);
  serverInfo.changed(spaceId);
}

export function writeFallbacks(spaceId: string, urls: string[]): void {
  spaceFallbacks.set(spaceId, urls);
  serverInfo.changed(spaceId);
}

export function writeSpaceName(spaceId: string, box: string | null): void {
  spaceNames.set(spaceId, box);
  serverInfo.changed(spaceId);
}

export function writeSpaceNote(spaceId: string, box: string | null): void {
  spaceNotes.set(spaceId, box);
  serverInfo.changed(spaceId);
}

/**
 * space id -> when a lock a re-seeded ledger restored stops admitting anyone.
 * The roster is empty after a restart, so without this window the re-seed
 * would lock out every member who was inside the Space when it went down.
 */
const spaceLockGrace = new Map<string, number>();

export function openLockGrace(spaceId: string): void {
  spaceLockGrace.set(spaceId, Date.now() + ROSTER_EXPIRY_MS);
}

export function endLockGrace(spaceId: string): void {
  spaceLockGrace.delete(spaceId);
}

export function inLockGrace(spaceId: string): boolean {
  return (spaceLockGrace.get(spaceId) ?? 0) > Date.now();
}

/**
 * `${spaceId}:${ownerId}` -> that owner's signed mark: a join naming that owner, or to a Space the server records them owning,
 * is refused as moved. Keyed by owner, so a mark anyone can sign under their own key refuses nobody else's Space. Each
 * mover's join re-seeds the marks it remembers (`movedFrom`), so a restart or the other host learns them from the first
 * mover to connect. Not a sticky map: those are deleted by Space id, and a mark outlives the Space it closed.
 */
export const spaceMoved = new Map<string, MovedMark>();

/** Records a verified mark; past MAX_STICKY_SPACES the oldest goes, so re-seeded marks cannot grow without bound. */
export function markMoved(mark: MovedMark): void {
  const key = `${mark.spaceId}:${mark.ownerId}`;
  spaceMoved.delete(key);
  spaceMoved.set(key, mark);
  if (spaceMoved.size > MAX_STICKY_SPACES) spaceMoved.delete(spaceMoved.keys().next().value!);
}

export function movedMark(spaceId: string, ownerId: string | null | undefined): MovedMark | undefined {
  return ownerId ? spaceMoved.get(`${spaceId}:${ownerId}`) : undefined;
}

/**
 * Every sticky space map, in one place. Eviction and reset both walk this rather
 * than repeating the list, so a new sticky map cannot be dropped from one of
 * them and silently outlive the Space it belongs to.
 */
const STICKY_SPACE_MAPS: readonly { delete(spaceId: string): boolean; clear(): void }[] = [
  spaceOwners,
  spaceOwnerChains,
  spaceBanners,
  spaceUiAccents,
  spaceNotes,
  spaceNames,
  spaceBans,
  spaceLedgers,
  spaceSwitches,
  spaceChat,
  spaceFallbacks,
  spaceHostAddresses,
  spaces,
  spaceRoomsRev,
  spaceLockGrace,
];

/**
 * Ephemeral room-session state, unlike the sticky space maps: a lock dies with the
 * room session that set it. The value is the userIds inside at the time, because
 * a lock blocks newcomers, not blips: a dropped connection may come back into it,
 * while leaving on purpose gives the place up.
 */
export const roomLocks = new Map<RoomId, Set<string>>();

/** `${roomId}:${userId}`, ephemeral like roomLocks. */
export const soundboardMutes = new Set<string>();

/** composite room id -> the room chat's last CHAT_REPLAY_MAX lines, ephemeral like roomLocks. */
export const roomChat = new Map<RoomId, ChatEntry[]>();

/** Appends as the newest line and the most recently used key. */
function pushRecent<K>(map: Map<K, ChatEntry[]>, key: K, entry: ChatEntry): void {
  const lines = map.get(key) ?? [];
  lines.push(entry);
  if (lines.length > CHAT_REPLAY_MAX) lines.shift();
  map.delete(key);
  map.set(key, lines);
}

export function rememberRoomChat(roomId: RoomId, entry: ChatEntry): void {
  pushRecent(roomChat, roomId, entry);
}

export function rememberSpaceChat(spaceId: string, entry: ChatEntry): void {
  pushRecent(spaceChat, spaceId, entry);
  trimSpaceChats();
}

/**
 * An edit swaps its sender's buffered line's box in place, keeping its place and age; `final` means
 * that entry is a roll, and `absent` that the sender holds no line with that mid here, so the edit is
 * relayed unbuffered. Matched by sender too: a mid is the sender's choice, so another member could
 * reuse one that aged out and, matched by mid alone, block its author's delete for everyone.
 */
export function reviseRecent<K>(map: Map<K, ChatEntry[]>, key: K, edit: Pick<LineReplay, 'userId' | 'mid' | 'box'>): 'replaced' | 'absent' | 'final' {
  const line = map.get(key)?.find((l) => l.mid === edit.mid && l.userId === edit.userId);
  if (!line) return 'absent';
  if ('nonce' in line) return 'final';
  line.box = edit.box;
  return 'replaced';
}

/** `${spaceId}\n${userId}`: keyed on the user, never the session, which a reconnect would refill. */
const rollBuckets: Record<string, RateState> = {};

export function spendRollToken(spaceId: string, userId: string, now = Date.now()): boolean {
  const key = `${spaceId}\n${userId}`;
  const take = takeToken(rollBuckets[key], now, ROLL_POLICY);
  if (!take.ok) return false;
  rollBuckets[key] = take.state;
  // A bucket refills within seconds, so only a flood of distinct rollers ever reaches this.
  if (Object.keys(rollBuckets).length > MAX_CONNECTIONS) pruneRateStates(rollBuckets, now, ROLL_POLICY);
  return true;
}

export function replayOf(lines: readonly ChatEntry[] | undefined, now = Date.now()): ChatReplay[] {
  return (lines ?? []).map(({ at, ...line }) => ({ ...line, ago: Math.max(0, now - at) }));
}

export function isRoomFeatureOff(conn: Connection, feature: RoomFeature): boolean {
  if (!conn.room) return false;
  const id = conn.room.slice(conn.space.length + 1);
  return spaces.get(conn.space)?.find((r) => r.id === id)?.featuresOff?.includes(feature) ?? false;
}

/** Muted userIds in one room, for the welcome carriage. */
export function mutedSoundboardsIn(roomId: RoomId): string[] {
  const prefix = `${roomId}:`;
  return [...soundboardMutes].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
}

/**
 * The last member left, so everything scoped to the room session goes with it.
 * Only the lock is announced: sidebars outside the room show it, and would
 * otherwise go on refusing entry to a room that is empty.
 */
export function endRoomSession(spaceId: string, roomId: RoomId): void {
  rooms.delete(roomId);
  spotlights.delete(roomId);
  roomChat.delete(roomId);
  for (const userId of mutedSoundboardsIn(roomId)) soundboardMutes.delete(`${roomId}:${userId}`);
  if (roomLocks.delete(roomId)) {
    broadcastSpace(spaceId, { type: 'room-lock-state', spaceId, room: roomId.slice(spaceId.length + 1), locked: false });
  }
}

/**
 * The longest-present member, i.e. the first entry of the room's
 * insertion-ordered members Map. Derived on demand: a join can never change it
 * (inserts at the end), so only the leave paths re-check and broadcast.
 */
export function roomModeratorId(roomId: RoomId | null): PeerId | null {
  if (!roomId) return null;
  const members = rooms.get(roomId);
  if (!members) return null;
  const first = members.keys().next();
  return first.done ? null : first.value;
}

/**
 * `prevModeratorId` is captured before a leave mutation. Skips emptied rooms:
 * they're deleted, and their next first joiner learns the role from `welcome`.
 */
export function syncRoomModerator(roomId: RoomId | null, prevModeratorId: PeerId | null): void {
  if (!roomId) return;
  const current = roomModeratorId(roomId);
  if (current !== null && current !== prevModeratorId) {
    broadcast(roomId, { type: 'moderator-state', holderId: current });
  }
}

/**
 * How long an offline member stays on the roster: what the USERS list shows and
 * what a locked Space readmits, so a blip is not a lockout. Outlives the Space
 * emptying, or the last member out would be a newcomer to their own locked Space.
 */
export const ROSTER_EXPIRY_MS = 10 * 60 * 1000;

/** space id -> userId -> presence, with the expiry armed while they are offline. */
const roster = new Map<string, Map<string, { presence: SpacePresence; expiry?: ReturnType<typeof setTimeout> }>>();

export function rosterKnows(spaceId: string, userId: string): boolean {
  return roster.get(spaceId)?.has(userId) ?? false;
}

export function presenceOf(spaceId: string, userId: string): SpacePresence | undefined {
  return roster.get(spaceId)?.get(userId)?.presence;
}

/** Sends the joiner the whole roster and everyone else their entry. */
export function arrive(conn: Connection, roomId: RoomId | null): void {
  const members = roster.get(conn.space) ?? new Map();
  roster.set(conn.space, members);
  clearTimeout(members.get(conn.peer.userId)?.expiry);
  const presence: SpacePresence = { peer: conn.peer, roomId };
  members.set(conn.peer.userId, { presence });
  while (members.size > MAX_IDENTITIES_PER_SPACE) {
    let oldest: SpacePresence | undefined;
    for (const e of members.values()) {
      if (e.presence.leftAt !== undefined && (!oldest || e.presence.leftAt < oldest.leftAt!)) oldest = e.presence;
    }
    if (!oldest) break;
    evict(conn.space, oldest.peer.userId);
  }
  send(conn.socket, { type: 'space-presence', presence: [...members.values()].map((e) => e.presence) });
  broadcastSpace(conn.space, { type: 'space-peer-update', presence }, conn);
}

export function move(conn: Connection, roomId: RoomId | null): void {
  const presence = presenceOf(conn.space, conn.peer.userId);
  if (!presence) return;
  presence.roomId = roomId;
  presence.peer = conn.peer;
  broadcastSpace(conn.space, { type: 'space-peer-room', userId: conn.peer.userId, roomId });
}

/** Marks them offline and arms the expiry. */
export function depart(conn: Connection): void {
  const entry = roster.get(conn.space)?.get(conn.peer.userId);
  // Only this exact session, or a peer who already rejoined on another socket gets ghosted offline.
  if (!entry || entry.presence.peer.id !== conn.peer.id) return;
  entry.presence.roomId = null;
  entry.presence.leftAt = Date.now();
  broadcastSpace(conn.space, { type: 'space-peer-room', userId: conn.peer.userId, roomId: null, leftAt: entry.presence.leftAt });
  entry.expiry = setTimeout(() => evict(conn.space, conn.peer.userId), ROSTER_EXPIRY_MS);
}

/** Off the roster now: the USERS list drops them and a locked Space no longer knows them. */
export function evict(spaceId: string, userId: string): void {
  const members = roster.get(spaceId);
  const entry = members?.get(userId);
  if (!entry) return;
  clearTimeout(entry.expiry);
  members!.delete(userId);
  if (members!.size === 0) roster.delete(spaceId);
  broadcastSpace(spaceId, { type: 'space-peer-remove', userId });
}

/** space id -> (peer id -> connection). Deleted when the last connection leaves. */
export const spaceConnections = new Map<string, Map<PeerId, Connection>>();

// Stickiness has no natural end: on a server strangers can reach, every distinct
// spaceId ever seen would stay resident until the process restarts. The LRUs
// below put a ceiling on it.

/** space id -> its last join or emptying; insertion-ordered = least recently active first. */
const stickyRecency = new Map<string, number>();

/** Module-private, so resetState can drop it with the rest. */
function clearStickyRecency(): void {
  stickyRecency.clear();
}

/** Whether `check-space` admits this id: every join touches it, eviction and a restart forget it. */
export function isKnownSpace(spaceId: string): boolean {
  return stickyRecency.has(spaceId);
}

function isSpaceIdle(spaceId: string): boolean {
  return (spaceConnections.get(spaceId)?.size ?? 0) === 0;
}

function isStickyEvictable(spaceId: string, now: number): boolean {
  return now - stickyRecency.get(spaceId)! > STICKY_IDLE_EVICT_MS && isSpaceIdle(spaceId);
}

/** Whether a join may hold this Space's sticky state: known, room to spare, or an evictable Space to make room. */
export function hasStickyRoomFor(spaceId: string, now = Date.now()): boolean {
  if (stickyRecency.has(spaceId) || stickyRecency.size < MAX_STICKY_SPACES) return true;
  for (const [id, touchedAt] of stickyRecency) {
    if (now - touchedAt <= STICKY_IDLE_EVICT_MS) return false; // recency-ordered: every later entry is newer
    if (isSpaceIdle(id)) return true;
  }
  return false;
}

/**
 * Call on every join and when a Space's last connection leaves: either is the signal a Space is still real.
 *
 * An evicted Space reverts to unclaimed/unbanned/unlocked, exactly as if the
 * server had restarted for that one Space: an already-accepted outcome that,
 * unlike a restart, only ever reaches Spaces that are empty and inactive for
 * STICKY_IDLE_EVICT_MS.
 */
export function touchStickySpace(spaceId: string, now = Date.now()): void {
  stickyRecency.delete(spaceId);
  stickyRecency.set(spaceId, now);

  // Refresh the banner's own recency too, so an active Space's banner isn't aged
  // out by a churn of new Spaces while the Space itself stays remembered.
  if (spaceBanners.has(spaceId)) {
    const banner = spaceBanners.get(spaceId)!;
    spaceBanners.delete(spaceId);
    spaceBanners.set(spaceId, banner);
  }
  const chat = spaceChat.get(spaceId);
  if (chat) {
    spaceChat.delete(spaceId);
    spaceChat.set(spaceId, chat);
  }

  for (const evicted of planLruEvictions(stickyRecency.keys(), stickyRecency.size, MAX_STICKY_SPACES, (id) => isStickyEvictable(id, now))) {
    stickyRecency.delete(evicted);
    for (const map of STICKY_SPACE_MAPS) map.delete(evicted);
    console.log(`[sticky-evict] space ${logTag(evicted)} empty and inactive past STICKY_IDLE_EVICT_MS; sticky state dropped`);
  }
  trimBanners();
  trimSpaceChats();
}

export function rememberUiAccent(spaceId: string, box: string | null): void {
  spaceUiAccents.set(spaceId, box);
  serverInfo.changed(spaceId);
}

export function rememberBanner(spaceId: string, box: string | null): void {
  spaceBanners.delete(spaceId);
  spaceBanners.set(spaceId, box);
  trimBanners();
  serverInfo.changed(spaceId);
}

/** Each owner field's map and its one writer: write through `write`, never `map.set`. */
export const OWNER_FIELD_STORES: { [F in SpaceOwnerField]: { map: Map<string, string | null>; write: (spaceId: string, box: string | null) => void } } = {
  name: { map: spaceNames, write: writeSpaceName },
  bannerDataUrl: { map: spaceBanners, write: rememberBanner },
  uiAccentColor: { map: spaceUiAccents, write: rememberUiAccent },
  note: { map: spaceNotes, write: writeSpaceNote },
};

function trimSpaceChats(): void {
  for (const evicted of planLruEvictions(spaceChat.keys(), spaceChat.size, MAX_STICKY_SPACE_CHATS, isSpaceIdle)) {
    spaceChat.delete(evicted);
  }
}

/** Safe to be aggressive: handleJoin re-seeds a missing banner from the next joiner's own cached copy, so eviction costs a round trip, never the picture. */
function trimBanners(): void {
  for (const evicted of planLruEvictions(spaceBanners.keys(), spaceBanners.size, MAX_STICKY_BANNERS, isSpaceIdle)) {
    spaceBanners.delete(evicted);
  }
}

export function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === socket.OPEN) sendRaw(socket, JSON.stringify(message));
}

function sendRaw(socket: WebSocket, payload: string): void {
  if (socket.readyState !== socket.OPEN) return;
  // terminate, not close: a close frame would queue behind the very backlog it is ending; its 'close' runs the normal disconnect.
  if (socket.bufferedAmount > MAX_BUFFERED_BYTES) socket.terminate();
  else socket.send(payload);
}

// Both broadcasts serialize the message ONCE and reuse the string. Calling
// send() per recipient re-runs JSON.stringify for every member, which for an
// avatar-bearing space-peer-update means re-encoding ~256 KB per member.
// Serialization is lazy, so a broadcast reaching nobody costs nothing.

/**
 * Only for an EMBEDDED server being stopped: the deployed process just exits.
 * Clearing the maps alone is not enough: the roster's expiries
 * hold live setTimeout handles, and a handle left armed across a stop/start
 * fires against the NEXT run's state, tearing down a Space that merely shares an
 * id. Cancel first, then clear.
 */
export function resetState(): void {
  for (const members of roster.values()) {
    for (const entry of members.values()) clearTimeout(entry.expiry);
  }

  rooms.clear();
  spotlights.clear();
  roomLocks.clear();
  soundboardMutes.clear();
  roomChat.clear();
  for (const key of Object.keys(rollBuckets)) delete rollBuckets[key];
  roster.clear();
  spaceConnections.clear();

  // Sticky state survives a Space emptying, but not the server itself stopping:
  // exactly the restart boundary these maps are already documented as clearing at.
  for (const map of STICKY_SPACE_MAPS) map.clear();
  spaceMoved.clear();
  clearStickyRecency();
}

/**
 * Runs `now` within the window; past `limit`, the latest `later` runs once the window lapses, if `conn` is still live.
 * A call that follows a lapsed window with a catch-up pending runs its own `later` instead and cancels the timer.
 */
export function deferPastLimit(slot: Deferral, conn: Connection, limit: number, windowMs: number, now: () => void, later: () => void = now): void {
  const t = Date.now();
  const rate = bumpRateWindow(slot.rate, t, limit, windowMs);
  slot.rate = rate.window;
  if (!rate.limited) {
    // A catch-up still pending runs as this call's `later`, which carries everything it would have sent.
    if (slot.timer) {
      clearTimeout(slot.timer);
      slot.timer = undefined;
      later();
    } else now();
    return;
  }
  slot.later = later;
  slot.timer ??= setTimeout(() => {
    slot.timer = undefined;
    if (spaceConnections.get(conn.space)?.get(conn.peer.id) === conn) slot.later?.();
  }, rate.window.resetAt - t + 1);
}

export function broadcast(room: RoomId | null, message: ServerMessage, exceptId?: PeerId): void {
  if (!room) return;
  const members = rooms.get(room);
  if (!members) return;
  let payload: string | undefined;
  for (const [peerId, conn] of members) {
    if (peerId === exceptId) continue;
    payload ??= JSON.stringify(message);
    sendRaw(conn.socket, payload);
  }
}

export function broadcastSpace(spaceId: string, message: ServerMessage, exceptConn?: Connection): void {
  const conns = spaceConnections.get(spaceId);
  if (!conns) return;
  let payload: string | undefined;
  for (const conn of conns.values()) {
    if (conn === exceptConn) continue;
    payload ??= JSON.stringify(message);
    sendRaw(conn.socket, payload);
  }
}
