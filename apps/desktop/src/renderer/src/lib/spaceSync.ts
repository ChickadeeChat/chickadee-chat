import {
  MAX_SPACE_FALLBACKS,
  endpointHost,
  fingerprintOf,
  isFreshJoinWelcome,
  type NonMirrorMessage,
  type Room,
  type ServerMessage,
  type SpaceInfo,
  type SpaceLedger,
  type SpaceOwnerField,
  type SpaceRoom,
} from '@chickadee/shared';
import { ownerVerdictOf } from './ownerPin';
import { unopenedRoom } from './peerBoxes';
import type { SfxType } from './sfx';
import type { SpacePatch } from './spaceRecord';

/**
 * Reduces the Space-scoped server messages into what the local Space record
 * should become, plus the handful of things that must happen alongside it.
 * `decideSpaceEdit`, at the bottom, is the same record's other direction.
 *
 * This is the Space half of what `applyPresenceUpdate` does for the Peer half:
 * both read the same wire, and both must stay pure so the cases that only
 * appear across a server restart or an offline window are reachable from a
 * test. Several message types are handled on BOTH sides: the presence reducer
 * keeps them in memory for the current connection, this one persists them onto
 * the Space, which is what survives the process.
 */
export interface SpaceSyncContext {
  /** The Space this client is currently connected to, or null. */
  currentSpaceId: string | null;
  currentRoomId: string | null;
  /** This client's stable identity. */
  userId: string;
  /**
   * Looks up the locally-known record. Deliberately a lookup rather than one
   * pre-resolved record: most messages name their own `spaceId`, which is not
   * always the Space we are connected to, and resolving the wrong one is
   * invisible at the call site.
   */
  findSpace: (spaceId: string) => SpaceInfo | undefined;
  /** Whether the one-shot moderation seed has already gone out on this connection. */
  seeded: boolean;
  /** The current Space's first address: its pin, loopback for a Space hosted here, else this build's default. */
  home: string;
  /** The address this connection dialed. */
  endpoint: string;
  /** Connected to a PC backup host (`onBackupHost`), which refuses the owner's writes. */
  onBackupHost: boolean;
}

/** Everything one message can ask for. Every field is optional and independent. */
export interface SpaceSyncResult {
  /** What one Space's record becomes: a message never names two Spaces, so it is one write. */
  record?: { spaceId: string; patch: SpacePatch };
  /** Edits made away from the Space, pushed because the server's copy would revert them. */
  send?: NonMirrorMessage[];
  cue?: SfxType;
  /** Send the one-shot moderation seed: this connection has confirmed us owner. */
  seed?: boolean;
  /** Return to the lobby with this notice; the space connection survives. */
  roomKickNotice?: string;
}

const EMPTY: SpaceSyncResult = {};

/**
 * A confirmed-owner message triggers the seed exactly once per connection, and
 * only for the Space we are actually connected to.
 */
function seedIfOwner(ctx: SpaceSyncContext, confirmedOwnerId: string | null): boolean {
  return Boolean(ctx.currentSpaceId) && !ctx.seeded && Boolean(ctx.userId) && confirmedOwnerId === ctx.userId;
}

/** State the server keeps per connection is ours to record only for the Space we are connected to: a Space may point at any server, so another's word on a Space it does not hold is not taken. */
function forCurrent(ctx: SpaceSyncContext, spaceId: string, patch: SpacePatch): SpaceSyncResult {
  return spaceId === ctx.currentSpaceId ? { record: { spaceId, patch } } : EMPTY;
}

/** Whether the address a connection dialed reaches the Space's own host, `home` being its first address. */
export function onOwnHost(home: string, endpoint: string): boolean {
  return endpointHost(home) === endpointHost(endpoint);
}

/** The pin follows its host: only between addresses of one certificate, and only on that host's own word that the pin is gone from its list. */
export function repinWithinHost(pin: string | undefined, endpoint: string, book: readonly string[]): string | null {
  if (!pin || fingerprintOf(pin) === null || endpoint === pin || endpointHost(endpoint) !== endpointHost(pin)) return null;
  const host = endpointHost(pin);
  return book.some((url) => endpointHost(url) === host) && !book.includes(pin) ? endpoint : null;
}

/**
 * A backup list from the connected server: whole from the Space's own host, else only that server's own entries,
 * replaced in place, because any server a Space walks could otherwise point every member anywhere for good.
 */
function receiveBackups(ctx: SpaceSyncContext, held: readonly string[], received: readonly string[], ledger?: SpaceLedger): string[] {
  // Under the owner's verified ledger only a granted host's addresses count, so a hostile server adds dead ends only under a fingerprint the owner granted.
  const urls = ledger?.hosts.length
    ? received.filter((url) => ledger.hosts.some((h) => ('url' in h ? h.url === url : h.fp === fingerprintOf(url))))
    : received;
  if (onOwnHost(ctx.home, ctx.endpoint)) return [...urls];
  const here = endpointHost(ctx.endpoint);
  const own = urls.filter((url) => endpointHost(url) === here);
  const kept = held.flatMap((url) => (endpointHost(url) !== here ? [url] : own.splice(0, 1)));
  return [...kept, ...own].slice(0, MAX_SPACE_FALLBACKS);
}

/** Each owner field's wire: the welcome field its box re-syncs in, and the message that sends it. Total, so a new field cannot compile undecided. */
const OWNER_WIRE: {
  [F in SpaceOwnerField]: { welcome: 'spaceNameBox' | 'bannerBox' | 'uiAccentBox'; send: (space: SpaceInfo, box: string | null) => NonMirrorMessage | null };
} = {
  name: { welcome: 'spaceNameBox', send: (space, box) => (box ? { type: 'rename-space', spaceId: space.id, box } : null) },
  bannerDataUrl: { welcome: 'bannerBox', send: (_space, box) => ({ type: 'set-banner', box }) },
  uiAccentColor: { welcome: 'uiAccentBox', send: (_space, box) => ({ type: 'set-space-ui-accent', box }) },
};
const OWNER_FIELDS = Object.keys(OWNER_WIRE) as SpaceOwnerField[];

/**
 * How an owner field reaches the server, sent at once while live, otherwise pushed on the next fresh
 * join: its box, so null while the box is not sealed yet.
 */
export function ownerSend(space: SpaceInfo, field: SpaceOwnerField): NonMirrorMessage | null {
  const box = space.boxes?.[field];
  return box === undefined ? null : OWNER_WIRE[field].send(space, box);
}

/**
 * A box for an owner field from the server, onto the record: one we already hold changes nothing, a new
 * one is held and marked for opening while the field keeps showing what it did, and null clears it.
 */
function receiveOwnerBox(space: SpaceInfo, field: SpaceOwnerField, box: string | null): SpacePatch {
  const held = space.boxes?.[field];
  if (box === held) return {};
  // Our own value, not sealed yet: a server holding no copy of it answers null, which must not clear it.
  if (box === null && held === undefined && space[field] != null) return {};
  const others = (space.sealed ?? []).filter((f) => f !== field);
  const sealed = box === null ? others : [...others, field];
  return { boxes: { ...space.boxes, [field]: box }, sealed: sealed.length ? sealed : undefined, ...(box === null ? { [field]: null } : {}) };
}

/** Each owner field's box from the server onto the record, in turn. */
function receiveOwnerBoxes(space: SpaceInfo, boxes: [SpaceOwnerField, string | null][]): SpacePatch {
  let next = space;
  const patch: SpacePatch = {};
  for (const [field, box] of boxes) {
    const step = receiveOwnerBox(next, field, box);
    next = { ...next, ...step };
    Object.assign(patch, step);
  }
  return patch;
}

/**
 * The server's room list onto ours. A room keeps what it opened to while its box is the one we hold;
 * a new box is marked for opening and shows our label meanwhile, or its place in the list.
 */
export function mergeRooms(held: readonly SpaceRoom[], wire: readonly Room[]): SpaceRoom[] {
  return wire.map((room, i) => {
    const mine = held.find((r) => r.id === room.id);
    if (mine && mine.box === room.box) {
      // The held object itself when nothing changed: the record compares by JSON, so a rebuilt room in another key order would save again.
      const same = mine.createdBy === room.createdBy && mine.userLimit === room.userLimit && String(mine.featuresOff) === String(room.featuresOff);
      return same ? mine : { ...room, label: mine.label, icon: mine.icon, ...(mine.sealed ? { sealed: true as const } : {}) };
    }
    const shown = mine ?? unopenedRoom(i);
    return { ...room, label: shown.label, icon: shown.icon, sealed: true as const };
  });
}

/**
 * An owner field as the server compares it. The name is case-SENSITIVE, like
 * the server's record and the welcome re-sync: folding case dropped the send
 * for a capitalisation-only rename, which the re-sync then reverted.
 */
function ownerValue(space: SpaceInfo, field: SpaceOwnerField): string | null {
  return field === 'name' ? space.name.trim() : space[field] ?? null;
}

export function decideSpaceSync(msg: ServerMessage, ctx: SpaceSyncContext): SpaceSyncResult {
  switch (msg.type) {
    case 'space-renamed': {
      const space = ctx.findSpace(msg.spaceId);
      return space ? forCurrent(ctx, msg.spaceId, receiveOwnerBox(space, 'name', msg.box)) : EMPTY;
    }

    case 'owner-state': {
      // useSignaling applies an owner-state only once the pin follows it, its hand-overs checked (lib/ownerPin.ts).
      const verdict = ctx.currentSpaceId ? ownerVerdictOf(ctx.currentSpaceId, msg, ctx.findSpace) : null;
      if (verdict?.kind !== 'follow') return EMPTY;
      const out: SpaceSyncResult = { record: { spaceId: msg.spaceId, patch: verdict.patch } };
      // A real transfer-in, not our own creation or claim confirming: the
      // locally-known owner was somebody else.
      if (msg.ownerId === ctx.userId && ctx.findSpace(msg.spaceId)?.ownerId !== ctx.userId) out.cue = 'ownership';
      if (seedIfOwner(ctx, msg.ownerId)) out.seed = true;
      return out;
    }

    case 'banner-state':
    case 'space-ui-accent-state': {
      const space = ctx.findSpace(msg.spaceId);
      const field = msg.type === 'banner-state' ? 'bannerDataUrl' : 'uiAccentColor';
      return space ? forCurrent(ctx, msg.spaceId, receiveOwnerBox(space, field, msg.box)) : EMPTY;
    }

    case 'rooms-updated': {
      const space = ctx.findSpace(msg.spaceId);
      return space ? forCurrent(ctx, msg.spaceId, { rooms: mergeRooms(space.rooms, msg.rooms), roomsRev: msg.rev }) : EMPTY;
    }

    case 'kicked':
      // A Space kick is lib/refusal.ts's. Room scope only returns us to the lobby; a refused
      // entry is not something done TO us, so it gets its notice without the moderation cue.
      if (msg.scope === 'space') return EMPTY;
      // A refusal of a room we clicked away from before it landed: the room we are in now stands.
      if (msg.room !== undefined && msg.room !== ctx.currentRoomId) return EMPTY;
      if (msg.reason === 'room-full') return { roomKickNotice: 'That room is full.' };
      if (msg.reason === 'room-locked') return { roomKickNotice: 'That room is locked.' };
      return {
        cue: 'kicked',
        roomKickNotice: msg.reason === 'room-deleted' ? 'This room was deleted.' : 'You were removed from the room.',
      };

    case 'ban-state':
      return forCurrent(ctx, msg.spaceId, { bannedUsers: msg.bannedUsers });

    case 'room-lock-state':
      return msg.spaceId === ctx.currentSpaceId && msg.room === ctx.currentRoomId
        ? { cue: msg.locked ? 'locked' : 'unlocked' }
        : EMPTY;

    case 'space-fallbacks-state': {
      // Persisted by EVERY member, not just the owner: the list has to be on
      // disk before the outage it exists for, since it cannot be fetched from
      // the server it replaces.
      const record = ctx.findSpace(msg.spaceId);
      const repin = repinWithinHost(record?.customSignalingUrl, ctx.endpoint, msg.urls);
      return forCurrent(ctx, msg.spaceId, {
        fallbackSignalingUrls: receiveBackups(ctx, record?.fallbackSignalingUrls ?? [], msg.urls, record?.ledger),
        ...(repin ? { customSignalingUrl: repin } : {}),
      });
    }

    case 'space-switch-state': {
      const out = forCurrent(ctx, msg.spaceId, { [msg.name]: msg.on });
      return out.record && msg.name === 'locked' ? { ...out, cue: msg.on ? 'locked' : 'unlocked' } : out;
    }

    case 'welcome': {
      const spaceId = ctx.currentSpaceId;
      if (!spaceId) return EMPTY;
      const out: SpaceSyncResult = {};
      const known = ctx.findSpace(spaceId);
      // Both welcomes carry the room list; only a fresh Space join carries the rest.
      const patch: SpacePatch = msg.rooms && known ? { rooms: mergeRooms(known.rooms, msg.rooms), roomsRev: msg.roomsRev ?? 0 } : {};

      // Fresh space-join only: a same-space room-switch welcome omits these
      // fields entirely, so `!== undefined` (not `?? null`) is what keeps an
      // ordinary room switch from wiping known banner state. A null owner is
      // never recorded: our join seeds the server from this record, so null
      // means nobody connected knew one, and erasing ours there is what offered
      // a restarted Space to whoever clicked Claim first.
      const verdict = ownerVerdictOf(spaceId, msg, ctx.findSpace);
      if (verdict?.kind === 'follow') Object.assign(patch, verdict.patch);
      if (msg.ownerId && seedIfOwner(ctx, msg.ownerId)) out.seed = true;
      // The owner's fields, re-synced: the only path by which a change we were
      // offline for reaches us, since the broadcast went to the sockets open at
      // the time. Omit-means-keep, so a field the server holds no record of
      // keeps ours.
      const sent = OWNER_FIELDS.map((field): [SpaceOwnerField, string | null | undefined] => [field, msg[OWNER_WIRE[field].welcome]]);
      // Unless ours is newer: an edit made while this Space was not the live one
      // never reached the server, so it PUSHES and that field's re-sync is
      // dropped: emitting both would revert the edit we are about to send.
      // A room-switch welcome carries no Space fields, and must not spend the markers.
      const held: SpaceOwnerField[] = (isFreshJoinWelcome(msg) && known?.pending) || [];
      // A backup host takes no unsigned write: the edits wait, and keep their fields, for the next primary welcome.
      const pending = ctx.onBackupHost ? [] : held;
      // Spent even when dropped: left standing they would suppress every future
      // change by whoever owns the Space now.
      if (pending.length > 0) patch.pending = undefined;
      // The server's own answer this connection, not our possibly-stale copy:
      // an edit it would refuse leaves us on a value nobody else has.
      const pushing = known && msg.ownerId === ctx.userId ? pending : [];
      const unsealed: SpaceOwnerField[] = [];
      for (const field of pushing) {
        const server = sent.find(([f]) => f === field)![1];
        // Not what the server already holds, as it does after our join seeded it.
        if ((server ?? null) === (known!.boxes?.[field] ?? null)) continue;
        const message = ownerSend(known!, field);
        if (message) (out.send ??= []).push(message);
        // Not sealed yet, so it waits for the next fresh join.
        else unsealed.push(field);
      }
      if (unsealed.length > 0) patch.pending = unsealed;
      if (known) {
        Object.assign(
          patch,
          receiveOwnerBoxes(
            { ...known, ...patch },
            sent.filter((e): e is [SpaceOwnerField, string | null] => e[1] !== undefined && !pushing.includes(e[0]) && !(ctx.onBackupHost && held.includes(e[0]))),
          ),
        );
      }

      if (msg.bannedUsers !== undefined) patch.bannedUsers = msg.bannedUsers;
      if (msg.spaceSwitches) Object.assign(patch, msg.spaceSwitches);
      if (msg.fallbackSignalingUrls !== undefined) {
        patch.fallbackSignalingUrls = receiveBackups(ctx, known?.fallbackSignalingUrls ?? [], msg.fallbackSignalingUrls, known?.ledger);
        const repin = repinWithinHost(known?.customSignalingUrl, ctx.endpoint, msg.fallbackSignalingUrls);
        if (repin) patch.customSignalingUrl = repin;
      }
      if (Object.keys(patch).length > 0) out.record = { spaceId, patch };

      return out;
    }

    default:
      return EMPTY;
  }
}

/** What a local edit may change: the owner's fields, and this machine's connection to the Space. */
export type SpaceEdit = Partial<Pick<SpaceInfo, 'name' | 'bannerDataUrl' | 'uiAccentColor' | 'customSignalingUrl' | 'joinSecret'>>;

/**
 * The other direction: what a local edit makes of the record, and which owner
 * fields must reach the server for it, once sealed (`ownerSend`). `live` means connected to THIS Space, since the
 * server applies an owner command to the Space of the connection that sent it.
 */
export function decideSpaceEdit(space: SpaceInfo, edit: SpaceEdit, live: boolean): { patch: SpacePatch; send: SpaceOwnerField[] } {
  const patch: SpacePatch = edit.name === undefined ? { ...edit } : { ...edit, name: edit.name.trim() };
  const next = { ...space, ...patch };
  const changed = OWNER_FIELDS.filter((f) => edit[f] !== undefined && ownerValue(next, f) !== ownerValue(space, f));
  if (changed.length === 0) return { patch, send: [] };
  // Sealed again from the new value, which also outranks a box from the server not opened yet.
  const boxes = Object.fromEntries(Object.entries(space.boxes ?? {}).filter(([f]) => !changed.includes(f as SpaceOwnerField)));
  const sealed = (space.sealed ?? []).filter((f) => !changed.includes(f));
  Object.assign(patch, { boxes: Object.keys(boxes).length ? boxes : undefined, sealed: sealed.length ? sealed : undefined });
  if (live) return { patch, send: changed };
  // Held for the next fresh join. Never on the live path too: that would
  // re-push on every later reconnect.
  patch.pending = [...new Set([...(space.pending ?? []), ...changed])];
  return { patch, send: [] };
}
