import type { WebSocket } from 'ws';
import type { Peer, PeerId, Room, RoomId, ServerMessage, SpacePresence } from '@chickadee/shared';
import { MAX_STICKY_BANNERS, MAX_STICKY_SPACES } from './config';
import { planLruEvictions } from './logic';

/** Everything we track about one connected socket. */
export interface Connection {
  socket: WebSocket;
  peer: Peer;
  space: string;
  room: RoomId | null;
}

/** room id -> (peer id -> connection). In-memory only; restart clears all state. */
export const rooms = new Map<RoomId, Map<PeerId, Connection>>();

/**
 * composite room id -> the single "stage" holder (spotlight). At most one peer
 * per room may hold the stage; a screen/camera on the stage streams at high
 * quality while everyone else's video is a compressed thumbnail. Server-arbitrated
 * so two claimants can't both win (mirror of the `room-full` reject pattern).
 */
export const spotlights = new Map<RoomId, { holderId: PeerId; kind: 'screen' | 'camera' }>();

/**
 * space id -> owning member's stable userId. Ephemeral (in-memory only) but,
 * unlike `spaces`/`spacePresence`, deliberately NOT cleared by
 * scheduleSpaceCleanup when a Space fully empties — a Space emptying out (e.g.
 * overnight) is routine, and resetting ownership then would let whoever
 * reconnects first silently and permanently claim it (no take-over mechanic
 * exists for ownership, unlike spotlight). Only a full server restart resets
 * this map.
 */
export const spaceOwners = new Map<string, string>();

/**
 * space id -> userId -> the identity token that claimed it (see
 * evaluateIdentityClaim). `userId` is client-asserted and visible to every
 * member via presence, while spaceOwners + the canModerate matrix + the
 * receiving client's file-transfer trust list all key on it — so this map is
 * what stops one member claiming another's authority simply by echoing their
 * userId back in a `join`.
 *
 * Sticky like spaceOwners/spaceBans (NOT cleared by scheduleSpaceCleanup): a
 * Space emptying overnight is routine and must not silently unbind everyone.
 * Only a full server restart resets it, which leaves a first-claim-wins window
 * right afterwards — the same residual limitation spaceOwners already has, and
 * unlike bans there's nothing a client could honestly re-seed here (any client
 * can assert any binding, so a seed would just move the race).
 */
export const spaceIdentities = new Map<string, Map<string, string>>();

/**
 * space id -> the Space's current banner + who set it. Same "not cleared on
 * empty" reasoning as spaceOwners above — it's sticky content, not
 * per-connection presence.
 *
 * Write through `rememberBanner`, never `.set` directly: a banner is up to 400 KB
 * and this map outlives the Space's occupancy, so it's the single largest
 * unbounded allocation in the process and carries its own tighter LRU cap.
 */
export const spaceBanners = new Map<string, { dataUrl: string | null; setBy: string }>();

/**
 * space id -> banned userId -> displayName captured at ban time. Sticky like
 * spaceOwners (NOT cleared by scheduleSpaceCleanup) — bans losing effect
 * whenever a Space empties overnight would defeat them. Only a full server
 * restart resets this map; the owner's client then re-seeds it from its
 * persisted copy via `seed-moderation`.
 */
export const spaceBans = new Map<string, Map<string, string>>();

/**
 * space id -> locked-to-newcomers flag. Sticky like spaceOwners/spaceBans and
 * re-seeded the same way. A Map (not a Set) on purpose: "no record" (post-
 * restart) must stay distinguishable from "recorded unlocked" so the
 * apply-if-absent seed rule can tell the two apart.
 */
export const spaceLocks = new Map<string, boolean>();

/**
 * space id -> backup signaling URLs, tried in order when the Space's usual
 * server is unreachable. Sticky like spaceLocks/spaceBans and re-seeded the
 * same way, and mirrored to every member rather than held only here: the list
 * cannot be delivered through the server it exists to replace, so it has to be
 * on each client's disk BEFORE the outage it is for.
 */
export const spaceFallbacks = new Map<string, string[]>();

/**
 * Composite room ids currently locked to new entrants. Ephemeral room-session
 * state (like `spotlights`, unlike the sticky space maps): cleared in the two
 * room-empty paths, so a lock dies with the room session that created it.
 */
export const roomLocks = new Set<RoomId>();

/**
 * The room's moderator: the longest-present member, i.e. the first entry of
 * the room's insertion-ordered members Map. Derived on demand — a join can
 * never change it (inserts at the end), so only the leave paths need to
 * re-check and broadcast.
 */
export function roomModeratorId(roomId: RoomId | null): PeerId | null {
  if (!roomId) return null;
  const members = rooms.get(roomId);
  if (!members) return null;
  const first = members.keys().next();
  return first.done ? null : first.value;
}

/**
 * Broadcast `moderator-state` to `roomId` if its derived moderator changed
 * versus `prevModeratorId` (captured before a leave mutation). Skips emptied
 * rooms — they're deleted, and their next first joiner learns the role from
 * `welcome`. Lives here (not handlers/) so both room.ts leave paths and
 * moderation.ts can call it without an import cycle.
 */
export function syncRoomModerator(roomId: RoomId | null, prevModeratorId: PeerId | null): void {
  if (!roomId) return;
  const current = roomModeratorId(roomId);
  if (current !== null && current !== prevModeratorId) {
    broadcast(roomId, { type: 'moderator-state', holderId: current });
  }
}

/** space id -> Room[] list. In-memory only; cleared when no users remain in the space. */
export const spaces = new Map<string, Room[]>();

/** space id -> userId -> SpacePresence */
export const spacePresence = new Map<string, Map<string, SpacePresence>>();

/** space id -> userId -> Timeout */
export const spaceTimeouts = new Map<string, Map<string, ReturnType<typeof setTimeout>>>();

/** space id -> (peer id -> connection). In-memory only; cleared when no users remain in the space. */
export const spaceConnections = new Map<string, Map<PeerId, Connection>>();

/** Grace window before a Space with no remaining connections is torn down, so a
 *  sole member reconnecting (heartbeat blip, dev same-userId handoff) doesn't make
 *  the Space momentarily report as non-existent to a check-space probe. */
export const SPACE_EXISTENCE_GRACE_MS = 5_000;

/** space id -> pending teardown timer. */
export const spaceGraceTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Tear down a Space's in-memory state after a grace window, but only if it still
 * has no live connections by the time the timer fires. A (re)join cancels this
 * via `spaceGraceTimers`, so a brief reconnect of the last member keeps the Space
 * continuously "live" for `check-space` probes.
 */
export function scheduleSpaceCleanup(spaceId: string): void {
  if (spaceGraceTimers.has(spaceId)) return;
  const timer = setTimeout(() => {
    spaceGraceTimers.delete(spaceId);
    const conns = spaceConnections.get(spaceId);
    if (conns && conns.size === 0) {
      spaceConnections.delete(spaceId);
      spaces.delete(spaceId);
      spacePresence.delete(spaceId);
      const timeouts = spaceTimeouts.get(spaceId);
      if (timeouts) {
        for (const t of timeouts.values()) clearTimeout(t);
        spaceTimeouts.delete(spaceId);
      }
      console.log(`[space-cleanup] space "${spaceId}" empty after grace; removed from server memory`);
    }
  }, SPACE_EXISTENCE_GRACE_MS);
  spaceGraceTimers.set(spaceId, timer);
}

// --- Sticky-state retention -----------------------------------------------
//
// spaceOwners/spaceIdentities/spaceBans/spaceLocks/spaceFallbacks/spaceBanners all deliberately
// survive scheduleSpaceCleanup — a Space emptying overnight is routine and must
// not reset ownership or bans. That stickiness has no natural end, though: on a
// server strangers can reach, every distinct spaceId ever seen would stay
// resident until the process restarts. These two LRUs put a ceiling on it.

/**
 * Recency of every Space holding sticky state (insertion-ordered = oldest
 * first). The value is unused — this is a set with an ordering guarantee.
 */
const stickyRecency = new Map<string, true>();

/** Module-private, so resetState (defined below) can drop it with the rest. */
function clearStickyRecency(): void {
  stickyRecency.clear();
}

/** True once a Space has no live connections, i.e. its sticky state is safe to drop. */
function isSpaceIdle(spaceId: string): boolean {
  return (spaceConnections.get(spaceId)?.size ?? 0) === 0;
}

/**
 * Mark a Space as recently used and evict the least-recently-used idle Spaces
 * past the caps. Call on every join — that's the signal a Space is still real.
 *
 * An evicted Space reverts to unclaimed/unbanned/unlocked, exactly as if the
 * server had restarted for that one Space. That's an already-accepted outcome
 * (every one of these maps is documented as restart-clearable) and, unlike a
 * restart, it only ever reaches Spaces that are both idle and the oldest thing
 * the server still remembers.
 */
export function touchStickySpace(spaceId: string): void {
  stickyRecency.delete(spaceId);
  stickyRecency.set(spaceId, true);

  // Refresh the banner's own recency too, so an active Space's banner isn't
  // aged out by a churn of new Spaces while the Space itself stays remembered.
  const banner = spaceBanners.get(spaceId);
  if (banner) {
    spaceBanners.delete(spaceId);
    spaceBanners.set(spaceId, banner);
  }

  for (const evicted of planLruEvictions(stickyRecency.keys(), stickyRecency.size, MAX_STICKY_SPACES, isSpaceIdle)) {
    stickyRecency.delete(evicted);
    spaceOwners.delete(evicted);
    spaceIdentities.delete(evicted);
    spaceBans.delete(evicted);
    spaceLocks.delete(evicted);
    spaceFallbacks.delete(evicted);
    spaceBanners.delete(evicted);
    console.log(`[sticky-evict] space "${evicted}" idle + least-recently-used; sticky state dropped`);
  }
  trimBanners();
}

/** Store a Space's banner, holding the banner map to its own (tighter) cap. */
export function rememberBanner(spaceId: string, entry: { dataUrl: string | null; setBy: string }): void {
  spaceBanners.delete(spaceId);
  spaceBanners.set(spaceId, entry);
  trimBanners();
}

/**
 * Drop the least-recently-touched idle banners past MAX_STICKY_BANNERS. Safe to
 * be aggressive: handleJoin re-seeds a missing banner from the next joiner's own
 * locally cached copy, so eviction costs a round trip, never the picture.
 */
function trimBanners(): void {
  for (const evicted of planLruEvictions(spaceBanners.keys(), spaceBanners.size, MAX_STICKY_BANNERS, isSpaceIdle)) {
    spaceBanners.delete(evicted);
  }
}

export function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

/** Send an already-serialized payload (see broadcast — one stringify, many sends). */
function sendRaw(socket: WebSocket, payload: string): void {
  if (socket.readyState === socket.OPEN) {
    socket.send(payload);
  }
}

// Both broadcasts serialize the message ONCE and reuse the string. The naive
// shape (calling send() per recipient) re-runs JSON.stringify for every member,
// which for an avatar-bearing space-peer-update means re-encoding a ~256 KB
// string per member. Serialization is lazy so a broadcast that reaches nobody —
// common, since most carry an `except` — costs nothing at all.

/**
 * Wipe every in-memory map and cancel every pending timer.
 *
 * Only for an EMBEDDED server being stopped (see startSignalingServer's
 * close()) — the deployed process just exits. Clearing the maps alone would not
 * be enough: `spaceTimeouts` and `spaceGraceTimers` hold live setTimeout
 * handles, and a handle left armed across a stop/start fires against the NEXT
 * run's state, tearing down a Space that only shares an id with the one the
 * timer was scheduled for. Cancel first, then clear.
 */
export function resetState(): void {
  for (const timer of spaceGraceTimers.values()) clearTimeout(timer);
  for (const timeouts of spaceTimeouts.values()) {
    for (const timer of timeouts.values()) clearTimeout(timer);
  }

  rooms.clear();
  spotlights.clear();
  roomLocks.clear();
  spaces.clear();
  spacePresence.clear();
  spaceTimeouts.clear();
  spaceConnections.clear();
  spaceGraceTimers.clear();

  // Sticky state too: it survives a Space emptying, but not the server itself
  // stopping — that is exactly the restart boundary every one of these maps is
  // already documented as clearing at.
  spaceOwners.clear();
  spaceIdentities.clear();
  spaceBanners.clear();
  spaceBans.clear();
  spaceLocks.clear();
  spaceFallbacks.clear();
  clearStickyRecency();
}

/** Send a message to every peer in a room except `exceptId`. */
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
