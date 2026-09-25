import type { NonMirrorMessage, ServerMessage, SpaceInfo } from '@chickadee/shared';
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
 * test. Several message types are handled on BOTH sides — the presence reducer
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
  /** Send the one-shot moderation seed — this connection has confirmed us owner. */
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

/** State the server keeps per connection is ours to record only for the Space we are connected to. */
function forCurrent(ctx: SpaceSyncContext, spaceId: string, patch: SpacePatch): SpaceSyncResult {
  return spaceId === ctx.currentSpaceId ? { record: { spaceId, patch } } : EMPTY;
}

export function decideSpaceSync(msg: ServerMessage, ctx: SpaceSyncContext): SpaceSyncResult {
  switch (msg.type) {
    case 'space-renamed':
      return ctx.findSpace(msg.spaceId)
        ? { record: { spaceId: msg.spaceId, patch: { name: msg.newSpaceName } } }
        : EMPTY;

    case 'owner-state': {
      const out: SpaceSyncResult = { record: { spaceId: msg.spaceId, patch: { ownerId: msg.ownerId } } };
      // A real transfer-in, not our own creation or claim confirming: the
      // locally-known owner was somebody else.
      if (msg.ownerId === ctx.userId && ctx.findSpace(msg.spaceId)?.ownerId !== ctx.userId) out.cue = 'ownership';
      if (msg.spaceId === ctx.currentSpaceId && seedIfOwner(ctx, msg.ownerId)) out.seed = true;
      return out;
    }

    case 'banner-state':
      return { record: { spaceId: msg.spaceId, patch: { bannerDataUrl: msg.bannerDataUrl } } };

    case 'space-ui-accent-state':
      return { record: { spaceId: msg.spaceId, patch: { uiAccentColor: msg.uiAccentColor } } };

    case 'rooms-updated':
      return forCurrent(ctx, msg.spaceId, { rooms: msg.rooms });

    case 'kicked':
      // Space scope is terminal and handled by the presence reducer; room scope
      // only returns us to the lobby. A refused entry is not something done TO
      // us, so it gets its notice without the moderation cue.
      if (msg.scope === 'space') return { cue: 'kicked' };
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

    case 'space-fallbacks-state':
      // Persisted by EVERY member, not just the owner: the list has to be on
      // disk before the outage it exists for, since it cannot be fetched from
      // the server it replaces.
      return forCurrent(ctx, msg.spaceId, { fallbackSignalingUrls: msg.urls });

    case 'space-shared-folders-state':
      return forCurrent(ctx, msg.spaceId, { sharedFoldersOff: msg.off });

    case 'space-lock-state':
      return msg.spaceId === ctx.currentSpaceId
        ? { record: { spaceId: msg.spaceId, patch: { locked: msg.locked } }, cue: msg.locked ? 'locked' : 'unlocked' }
        : EMPTY;

    case 'welcome': {
      const spaceId = ctx.currentSpaceId;
      if (!spaceId) return EMPTY;
      const out: SpaceSyncResult = {};
      // Both welcomes carry the room list; only a fresh Space join carries the rest.
      const patch: SpacePatch = msg.rooms ? { rooms: msg.rooms } : {};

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
      if (msg.bannerDataUrl !== undefined) patch.bannerDataUrl = msg.bannerDataUrl;
      if (msg.uiAccentColor !== undefined) patch.uiAccentColor = msg.uiAccentColor;
      // Two directions over one field, decided together so neither can race the
      // other. Ours is newer when a rename never reached the server (made while
      // this Space was not the live one), so it PUSHES and the re-sync below is
      // skipped — emitting both would revert the rename we are about to send.
      // Otherwise the re-sync runs: it is the only path by which a rename we
      // were offline for reaches us, since the broadcast went to the sockets
      // open at the time. Same omit-means-keep rule, so a Space the server has
      // no name record for keeps ours.
      const known = ctx.findSpace(spaceId);
      // `msg.ownerId === undefined` is the fresh-join gate above: a room-switch
      // welcome carries no Space fields, and must not spend the marker.
      const pending = msg.ownerId === undefined ? undefined : known?.pendingName;
      // The server's own answer this connection, not our possibly-stale copy —
      // a rename it would refuse leaves us on a name nobody else has.
      const stillOurs = msg.ownerId === ctx.userId;
      // Spent even when dropped: left standing it would suppress every future
      // rename by whoever owns the Space now.
      if (pending !== undefined) patch.pendingName = undefined;
      if (pending !== undefined && stillOurs) {
        out.send = [{ type: 'rename-space', spaceId, newSpaceName: pending }];
      } else if (msg.spaceName !== undefined && known && known.name !== msg.spaceName) {
        patch.name = msg.spaceName;
      }

      if (msg.bannedUsers !== undefined) patch.bannedUsers = msg.bannedUsers;
      if (msg.spaceLocked !== undefined) patch.locked = msg.spaceLocked;
      if (msg.sharedFoldersOff !== undefined) patch.sharedFoldersOff = msg.sharedFoldersOff;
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
 * The other direction: what a local edit makes of the record, and what must
 * reach the server for it. `live` means connected to THIS Space, since the
 * server applies an owner command to the Space of the connection that sent it.
 */
export function decideSpaceEdit(space: SpaceInfo, edit: SpaceEdit, live: boolean): { patch: SpacePatch; send: NonMirrorMessage[] } {
  const patch: SpacePatch = { ...edit };
  const send: NonMirrorMessage[] = [];
  if (edit.name !== undefined) {
    const name = edit.name.trim();
    patch.name = name;
    // Case-SENSITIVE, like the server's record and the welcome re-sync that
    // compares against it: folding case dropped the send for a
    // capitalisation-only rename, which the re-sync then reverted.
    if (name !== space.name.trim()) {
      if (live) send.push({ type: 'rename-space', spaceId: space.id, newSpaceName: name });
      // Never marked on the live path too: that would re-push on every later reconnect.
      else patch.pendingName = name;
    }
  }
  if (live && edit.bannerDataUrl !== undefined) send.push({ type: 'set-banner', bannerDataUrl: edit.bannerDataUrl });
  if (live && edit.uiAccentColor !== undefined) send.push({ type: 'set-space-ui-accent', uiAccentColor: edit.uiAccentColor });
  return { patch, send };
}
