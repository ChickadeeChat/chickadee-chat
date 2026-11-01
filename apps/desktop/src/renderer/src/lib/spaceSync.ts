import {
  isFreshJoinWelcome,
  type NonMirrorMessage,
  type Room,
  type ServerMessage,
  type SpaceInfo,
  type SpaceOwnerField,
  type SpaceRoom,
} from '@chickadee/shared';
import { joinDeniedMessage } from '../hooks/presenceReducer';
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
  /** Put out of the Space: remove it from the list, with this notice. */
  removal?: { spaceId: string; notice: string };
}

const EMPTY: SpaceSyncResult = {};

/**
 * A confirmed-owner message triggers the seed exactly once per connection, and
 * only for the Space we are actually connected to.
 */
function seedIfOwner(ctx: SpaceSyncContext, confirmedOwnerId: string | null): boolean {
  return Boolean(ctx.currentSpaceId) && !ctx.seeded && Boolean(ctx.userId) && confirmedOwnerId === ctx.userId;
}

/** State the server keeps per connection is ours to record only for the Space we are connected to. */
function forCurrent(ctx: SpaceSyncContext, spaceId: string, patch: SpacePatch): SpaceSyncResult {
  return spaceId === ctx.currentSpaceId ? { record: { spaceId, patch } } : EMPTY;
}

/**
 * A Space kick or ban removes the Space, since what is left behind is an empty
 * copy that no longer connects. Coming back takes an invite code, and the
 * removal keeps the identity token, so a ban still holds on the re-add.
 */
function removedFrom(ctx: SpaceSyncContext, spaceId: string, notice: (name: string | null) => string): SpaceSyncResult {
  const space = spaceId === ctx.currentSpaceId ? ctx.findSpace(spaceId) : undefined;
  // A sealed name is the placeholder or a stale one.
  return space ? { removal: { spaceId, notice: notice(space.sealed?.includes('name') ? null : space.name) } } : EMPTY;
}

/** A joined Space no welcome has filled yet: its name and rooms still wait on the server. */
const neverWelcomed = (space: SpaceInfo): boolean =>
  space.rooms.length === 0 && !!space.sealed?.includes('name') && space.boxes?.name === undefined;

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
      return space ? { record: { spaceId: msg.spaceId, patch: receiveOwnerBox(space, 'name', msg.box) } } : EMPTY;
    }

    case 'owner-state': {
      const out: SpaceSyncResult = { record: { spaceId: msg.spaceId, patch: { ownerId: msg.ownerId } } };
      // A real transfer-in, not our own creation or claim confirming: the
      // locally-known owner was somebody else.
      if (msg.ownerId === ctx.userId && ctx.findSpace(msg.spaceId)?.ownerId !== ctx.userId) out.cue = 'ownership';
      if (msg.spaceId === ctx.currentSpaceId && seedIfOwner(ctx, msg.ownerId)) out.seed = true;
      return out;
    }

    case 'banner-state':
    case 'space-ui-accent-state': {
      const space = ctx.findSpace(msg.spaceId);
      const field = msg.type === 'banner-state' ? 'bannerDataUrl' : 'uiAccentColor';
      return space ? { record: { spaceId: msg.spaceId, patch: receiveOwnerBox(space, field, msg.box) } } : EMPTY;
    }

    case 'rooms-updated': {
      const space = ctx.findSpace(msg.spaceId);
      return space ? forCurrent(ctx, msg.spaceId, { rooms: mergeRooms(space.rooms, msg.rooms) }) : EMPTY;
    }

    case 'kicked':
      // Room scope only returns us to the lobby. A refused entry is not
      // something done TO us, so it gets its notice without the moderation cue.
      if (msg.scope === 'space') {
        return {
          cue: 'kicked',
          ...removedFrom(ctx, msg.spaceId, (name) => `${msg.reason === 'banned' ? 'You were banned from' : 'You were removed from'} ${name ?? 'this Space'}.`),
        };
      }
      if (msg.reason === 'room-full') return { roomKickNotice: 'That room is full.' };
      if (msg.reason === 'room-locked') return { roomKickNotice: 'That room is locked.' };
      return {
        cue: 'kicked',
        roomKickNotice: msg.reason === 'room-deleted' ? 'This room was deleted.' : 'You were removed from the room.',
      };

    case 'join-denied': {
      // A lock, a full Space or an identity clash can pass; a ban holds until lifted, and a moved Space never comes back.
      if (msg.reason === 'banned') return removedFrom(ctx, msg.spaceId, (name) => `You are banned from ${name ?? 'this Space'}.`);
      if (msg.reason === 'space-moved') return removedFrom(ctx, msg.spaceId, (name) => `${name ?? 'This Space'} moved · Ask the owner for the new code`);
      // A refused first join would leave an empty "Space" whose pasted key stopped waiting; the code pasted again starts clean.
      const space = ctx.findSpace(msg.spaceId);
      return space && neverWelcomed(space) ? removedFrom(ctx, msg.spaceId, () => joinDeniedMessage(msg.reason)) : EMPTY;
    }

    case 'ban-state':
      return forCurrent(ctx, msg.spaceId, { bannedUsers: msg.bannedUsers });

    case 'room-lock-state':
      return msg.spaceId === ctx.currentSpaceId && msg.room === ctx.currentRoomId
        ? { cue: msg.locked ? 'locked' : 'unlocked' }
        : EMPTY;

    case 'space-fallbacks-state':
      // Persisted by EVERY member, not just the owner: the list has to be on
      // disk before the outage it exists for, since it cannot be fetched from
      // the server it replaces.
      return forCurrent(ctx, msg.spaceId, { fallbackSignalingUrls: msg.urls });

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
      const patch: SpacePatch = msg.rooms && known ? { rooms: mergeRooms(known.rooms, msg.rooms) } : {};

      // Fresh space-join only: a same-space room-switch welcome omits these
      // fields entirely, so `!== undefined` (not `?? null`) is what keeps an
      // ordinary room switch from wiping known banner state. A null owner is
      // never recorded: our join seeds the server from this record, so null
      // means nobody connected knew one, and erasing ours there is what offered
      // a restarted Space to whoever clicked Claim first.
      if (msg.ownerId) {
        patch.ownerId = msg.ownerId;
        if (seedIfOwner(ctx, msg.ownerId)) out.seed = true;
      }
      // The owner's fields, re-synced: the only path by which a change we were
      // offline for reaches us, since the broadcast went to the sockets open at
      // the time. Omit-means-keep, so a field the server holds no record of
      // keeps ours.
      const sent = OWNER_FIELDS.map((field): [SpaceOwnerField, string | null | undefined] => [field, msg[OWNER_WIRE[field].welcome]]);
      // Unless ours is newer: an edit made while this Space was not the live one
      // never reached the server, so it PUSHES and that field's re-sync is
      // dropped: emitting both would revert the edit we are about to send.
      // A room-switch welcome carries no Space fields, and must not spend the markers.
      const pending: SpaceOwnerField[] = (isFreshJoinWelcome(msg) && known?.pending) || [];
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
            sent.filter((e): e is [SpaceOwnerField, string | null] => e[1] !== undefined && !pushing.includes(e[0])),
          ),
        );
      }

      if (msg.bannedUsers !== undefined) patch.bannedUsers = msg.bannedUsers;
      if (msg.spaceSwitches) Object.assign(patch, msg.spaceSwitches);
      if (msg.fallbackSignalingUrls !== undefined) patch.fallbackSignalingUrls = msg.fallbackSignalingUrls;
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
