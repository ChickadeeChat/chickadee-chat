import {
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  clampRoomUserLimit,
  clampString,
  sanitizeRoomFeatures,
  type PeerId,
  type Room,
} from '@chickadee/shared';

// Pure decisions, kept free of sockets and the in-memory maps so they are unit
// testable — the handlers own the side effects.

export interface SpotlightSlot {
  holderId: PeerId;
  kind: 'screen' | 'camera';
}

export type SpotlightDecision = { grant: true } | { grant: false; busyHolderId: PeerId };

/** Grant if the slot is free, already held by the claimant, or `force`; otherwise report who holds it. */
export function evaluateSpotlightClaim(
  current: SpotlightSlot | undefined,
  claimantId: PeerId,
  force: boolean,
): SpotlightDecision {
  if (current && current.holderId !== claimantId && !force) {
    return { grant: false, busyHolderId: current.holderId };
  }
  return { grant: true };
}

export interface RateWindow {
  count: number;
  resetAt: number;
}

/** Counts one message, resetting the window when it lapses. */
export function bumpRateWindow(
  r: RateWindow | undefined,
  now: number,
  limit: number,
  windowMs: number,
): { window: RateWindow; limited: boolean } {
  const window = !r || now > r.resetAt ? { count: 0, resetAt: now + windowMs } : r;
  window.count += 1;
  return { window, limited: window.count > limit };
}

export interface SanitizedJoin {
  spaceId: string;
  userId: string;
  room: string | null;
  joinRooms: Room[];
}

/**
 * Rejected outright (null) without a sane spaceId, which is an in-memory map
 * key, or userId, which every authority check keys on.
 */
export function sanitizeJoinRequest(msg: {
  spaceId: string;
  userId: string;
  room?: string | null;
  rooms?: Room[];
}): SanitizedJoin | null {
  const spaceId = clampString(msg.spaceId, MAX_ID_LEN);
  const userId = clampString(msg.userId, MAX_ID_LEN);
  if (!spaceId || !userId) return null;
  const room = msg.room == null ? null : clampString(msg.room, MAX_ID_LEN) || null;
  // The joiner's local list may SEED the space (incl. `createdBy` stamps, which
  // is how governance survives a server restart), so sanitize it like any other
  // client field.
  const joinRooms = sanitizeRoomList(msg.rooms);
  return { spaceId, userId, room, joinRooms };
}

export type IdentityDecision =
  /** Bind `presented` to this userId — no prior record existed. */
  | { verdict: 'adopt'; token: string }
  /** The presented token matches the binding. */
  | { verdict: 'ok' }
  /** No usable token, or someone else holds this userId's binding. */
  | { verdict: 'deny' };

/**
 * Adopt-if-absent, enforce-if-present. The token is a client-minted opaque
 * secret, so it never travels server -> client and there is nothing on the wire
 * for another member to capture. A join without a usable one is refused even
 * for an unbound userId, since it could only be admitted unbound.
 */
export function evaluateIdentityClaim(p: {
  stored: string | undefined;
  presented: string | null;
}): IdentityDecision {
  if (p.presented === null) return { verdict: 'deny' };
  if (p.stored === undefined) return { verdict: 'adopt', token: p.presented };
  return p.stored === p.presented ? { verdict: 'ok' } : { verdict: 'deny' };
}

export type JoinGateDecision = 'ok' | 'banned' | 'space-locked';

/**
 * Ban beats lock, so a banned user gets the honest reason even when the space is
 * also locked. A locked space still admits the owner and anyone the presence
 * roster knows (members and <10-min-offline reconnects) — Lock Space blocks
 * newcomers, not blips.
 */
export function evaluateJoinGate(p: {
  isBanned: boolean;
  spaceLocked: boolean;
  isOwner: boolean;
  knownToPresence: boolean;
}): JoinGateDecision {
  if (p.isBanned) return 'banned';
  if (p.spaceLocked && !p.isOwner && !p.knownToPresence) return 'space-locked';
  return 'ok';
}

/** The refusals double as the `kicked` reason the refused peer is sent. */
export type RoomEntryDecision = 'ok' | 'room-locked' | 'room-full';

/**
 * Lock beats full (the lock is the intended signal). A lock blocks newcomers, not
 * blips: the owner and anyone it remembers get past it. Nobody gets past the cap,
 * whether that is the 8-person mesh bound or the room's own user limit.
 */
export function evaluateRoomEntry(p: {
  locked: boolean;
  knownToLock: boolean;
  isOwner: boolean;
  memberCount: number;
  cap: number;
}): RoomEntryDecision {
  if (p.locked && !p.isOwner && !p.knownToLock) return 'room-locked';
  if (p.memberCount >= p.cap) return 'room-full';
  return 'ok';
}

export type ModAction =
  | 'kick-room'
  | 'kick-space'
  | 'ban'
  | 'unban'
  | 'lock-room'
  | 'lock-space'
  | 'transfer'
  | 'set-fallbacks'
  | 'shared-folders'
  | 'mute-soundboard';

const OWNER_ONLY_ACTIONS: ReadonlySet<ModAction> = new Set([
  'kick-space',
  'ban',
  'unban',
  'lock-space',
  'transfer',
  // Owner-only because this list decides which servers every member's client
  // connects to when the primary is unreachable.
  'set-fallbacks',
  'shared-folders',
]);
/** Aimed at a specific user, vs. a room/space toggle. */
const TARGETED_ACTIONS: ReadonlySet<ModAction> = new Set(['kick-room', 'kick-space', 'ban', 'mute-soundboard']);

/**
 * The single authority matrix every moderation handler opens with. Owner:
 * everything, but never against themselves. Moderator: kick-room, lock-room and
 * mute-soundboard, confined to their own room, never against the owner or
 * themselves. `unban`/`transfer`/locks are untargeted; handlers enforce operand
 * validity separately.
 */
export function canModerate(
  action: ModAction,
  ctx: {
    isOwner: boolean;
    isModerator: boolean;
    targetInActorRoom: boolean;
    targetIsOwner: boolean;
    targetIsSelf: boolean;
  },
): boolean {
  if (!ctx.isOwner && !ctx.isModerator) return false;
  if (OWNER_ONLY_ACTIONS.has(action) && !ctx.isOwner) return false;
  if (TARGETED_ACTIONS.has(action)) {
    if (ctx.targetIsSelf) return false;
    if (!ctx.isOwner) {
      // Moderator-grade: room-confined, and the owner is untouchable.
      if (!ctx.targetInActorRoom || ctx.targetIsOwner) return false;
    }
  }
  return true;
}

/** An anti-nonsense bound for an 8-person hangout app. */
export const MAX_ROOMS = 64;

/** `createdBy` is clamped but otherwise passed through — `evaluateRoomsUpdate` decides whether to trust it. */
export function sanitizeRoomList(value: unknown): Room[] {
  if (!Array.isArray(value)) return [];
  const out: Room[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (out.length >= MAX_ROOMS) break;
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<Room>;
    const id = clampString(e.id, MAX_ID_LEN);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const createdBy = clampString(e.createdBy, MAX_ID_LEN);
    const userLimit = clampRoomUserLimit(e.userLimit);
    const featuresOff = sanitizeRoomFeatures(e.featuresOff);
    out.push({
      id,
      label: clampString(e.label, MAX_DISPLAY_NAME_LEN) || id,
      icon: clampString(e.icon, MAX_ID_LEN),
      ...(createdBy ? { createdBy } : {}),
      ...(userLimit ? { userLimit } : {}),
      ...(featuresOff.length ? { featuresOff } : {}),
    });
  }
  return out;
}

/** `removed` names the rooms the update deleted, whose live sessions the caller has to empty. */
export type RoomsUpdateDecision = { ok: true; rooms: Room[]; removed: string[] } | { ok: false };

/**
 * Diffs proposed vs current on the stable room id:
 * - Surviving rooms keep their CURRENT `createdBy`, so a sender can never
 *   re-stamp someone else's (or an unstamped) room; adds are stamped with the sender.
 * - Owner: anything. Non-owner: may edit (name, icon, user limit, features) or remove
 *   only rooms they created (unstamped rooms are owner-managed), and may hold at most ONE created
 *   room afterwards — which permits delete-then-recreate in one update but
 *   blocks a second room.
 *
 * On deny the caller resyncs the SENDER alone, so their optimistic local update
 * reverts.
 */
export function evaluateRoomsUpdate(
  current: readonly Room[],
  proposedRaw: unknown,
  isOwner: boolean,
  userId: string,
): RoomsUpdateDecision {
  const proposed = sanitizeRoomList(proposedRaw);
  const currentById = new Map(current.map((r) => [r.id, r]));

  const rooms: Room[] = proposed.map((p) => {
    const existing = currentById.get(p.id);
    const createdBy = existing ? existing.createdBy : userId || undefined;
    const { createdBy: _claimed, ...rest } = p;
    return createdBy ? { ...rest, createdBy } : rest;
  });

  if (!isOwner) {
    const ownsRoom = (r: Room | undefined): boolean => !!userId && r?.createdBy === userId;
    for (const cur of current) {
      const next = rooms.find((r) => r.id === cur.id);
      if (!next) {
        if (!ownsRoom(cur)) return { ok: false };
      } else if (
        next.label !== cur.label ||
        next.icon !== cur.icon ||
        next.userLimit !== cur.userLimit ||
        // Both sides are sanitized into one canonical order, so the joined form compares.
        String(next.featuresOff) !== String(cur.featuresOff)
      ) {
        if (!ownsRoom(cur)) return { ok: false };
      }
    }
    if (rooms.some((r) => !currentById.has(r.id))) {
      if (!userId) return { ok: false };
      if (rooms.filter((r) => r.createdBy === userId).length > 1) return { ok: false };
    }
  }
  const kept = new Set(rooms.map((r) => r.id));
  return { ok: true, rooms, removed: current.filter((r) => !kept.has(r.id)).map((r) => r.id) };
}

/**
 * Apply-if-absent: owners/bans/locks are sticky and only vanish together on a
 * full server restart, so "no record" precisely identifies the restart case and
 * late or duplicate seeds become no-ops.
 */
export function shouldAdoptSeed(p: {
  hasBanRecord: boolean;
  hasLockRecord: boolean;
  hasFallbackRecord: boolean;
  hasNameRecord: boolean;
  hasSharedFoldersRecord: boolean;
}): {
  adoptBans: boolean;
  adoptLock: boolean;
  adoptFallbacks: boolean;
  adoptName: boolean;
  adoptSharedFolders: boolean;
} {
  return {
    adoptBans: !p.hasBanRecord,
    adoptLock: !p.hasLockRecord,
    adoptFallbacks: !p.hasFallbackRecord,
    adoptName: !p.hasNameRecord,
    adoptSharedFolders: !p.hasSharedFoldersRecord,
  };
}

/**
 * Callers keep recency by re-inserting on touch (delete-then-set), so a Map's
 * natural iteration order IS oldest-first.
 *
 * `isEvictable` is what stops the cap discarding state still in use: a Space
 * occupied continuously for days receives no new joins, so it drifts to the
 * oldest end of the recency list while very much alive. Skipping those and
 * continuing down the list means an over-cap map with nothing evictable stays
 * over cap — the right failure, since dropping a live Space's owner is worse
 * than holding a few extra entries.
 */
export function planLruEvictions<K>(
  keys: Iterable<K>,
  size: number,
  max: number,
  isEvictable: (key: K) => boolean = () => true,
): K[] {
  if (size <= max) return [];
  let excess = size - max;
  const out: K[] = [];
  for (const key of keys) {
    if (excess <= 0) break;
    if (!isEvictable(key)) continue;
    out.push(key);
    excess -= 1;
  }
  return out;
}

/**
 * Behind a reverse proxy every socket's raw remoteAddress is the proxy, so an
 * unadjusted per-IP cap would throttle the whole server as one client. The proxy
 * APPENDS what it observed to `x-forwarded-for`, so the LAST entry is the only
 * one it vouches for — a forged header only pollutes the earlier entries. Taking
 * the FIRST entry (the more common idiom) would make the cap trivially evadable.
 */
export function resolveClientIp(forwardedFor: string | undefined, remoteAddress: string | undefined): string {
  if (forwardedFor) {
    const hops = forwardedFor.split(',');
    const last = hops[hops.length - 1]?.trim();
    if (last) return last;
  }
  return remoteAddress?.trim() || 'unknown';
}

/**
 * An existing member always gets back in: a reconnect races its own
 * not-yet-reaped ghost, so counting them would lock people out of their own full
 * Space on every network blip. Counting is by distinct userId for the same reason.
 */
export function evaluateSpaceCapacity(p: {
  memberCount: number;
  alreadyMember: boolean;
  cap: number;
}): 'ok' | 'space-full' {
  if (p.alreadyMember) return 'ok';
  return p.memberCount >= p.cap ? 'space-full' : 'ok';
}
