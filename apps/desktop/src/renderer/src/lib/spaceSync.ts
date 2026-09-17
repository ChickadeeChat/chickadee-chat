import type { BannedUser, ServerMessage, SpaceInfo } from '@chickadee/shared';
import type { SfxType } from './sfx';

/**
 * Reduces the Space-scoped server messages into what the local Space record
 * should become, plus the handful of things that must happen alongside it.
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

export interface SpaceModerationPatch {
  bannedUsers?: BannedUser[];
  locked?: boolean;
  sharedFoldersOff?: boolean;
  fallbackSignalingUrls?: string[];
}

/** Everything one message can ask for. Every field is optional and independent. */
export interface SpaceSyncResult {
  /** Rename: the record's other connection fields are preserved by the caller. */
  rename?: { spaceId: string; name: string };
  ownerId?: { spaceId: string; ownerId: string | null };
  banner?: { spaceId: string; bannerDataUrl: string | null };
  uiAccent?: { spaceId: string; uiAccentColor: string | null };
  moderation?: { spaceId: string; patch: SpaceModerationPatch };
  cue?: SfxType;
  /** Send the one-shot moderation seed — this connection has confirmed us owner. */
  seed?: boolean;
  /**
   * The offline-rename marker is spent. `push` carries it to the server; a bare
   * `spaceId` means it was dropped unsent, because the server no longer agrees
   * we own this Space and `rename` carries the server's name instead.
   */
  pendingRename?: { spaceId: string; push?: string };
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

export function decideSpaceSync(msg: ServerMessage, ctx: SpaceSyncContext): SpaceSyncResult {
  switch (msg.type) {
    case 'space-renamed':
      return ctx.findSpace(msg.spaceId)
        ? { rename: { spaceId: msg.spaceId, name: msg.newSpaceName } }
        : EMPTY;

    case 'owner-state': {
      const out: SpaceSyncResult = { ownerId: { spaceId: msg.spaceId, ownerId: msg.ownerId } };
      // A real transfer-in, not our own creation or claim confirming: the
      // locally-known owner was somebody else.
      if (msg.ownerId === ctx.userId && ctx.findSpace(msg.spaceId)?.ownerId !== ctx.userId) out.cue = 'ownership';
      if (msg.spaceId === ctx.currentSpaceId && seedIfOwner(ctx, msg.ownerId)) out.seed = true;
      return out;
    }

    case 'banner-state':
      return { banner: { spaceId: msg.spaceId, bannerDataUrl: msg.bannerDataUrl } };

    case 'space-ui-accent-state':
      return { uiAccent: { spaceId: msg.spaceId, uiAccentColor: msg.uiAccentColor } };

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
      return msg.spaceId === ctx.currentSpaceId
        ? { moderation: { spaceId: msg.spaceId, patch: { bannedUsers: msg.bannedUsers } } }
        : EMPTY;

    case 'room-lock-state':
      return msg.spaceId === ctx.currentSpaceId && msg.room === ctx.currentRoomId
        ? { cue: msg.locked ? 'locked' : 'unlocked' }
        : EMPTY;

    case 'space-fallbacks-state':
      // Persisted by EVERY member, not just the owner: the list has to be on
      // disk before the outage it exists for, since it cannot be fetched from
      // the server it replaces.
      return msg.spaceId === ctx.currentSpaceId
        ? { moderation: { spaceId: msg.spaceId, patch: { fallbackSignalingUrls: msg.urls } } }
        : EMPTY;

    case 'space-shared-folders-state':
      return msg.spaceId === ctx.currentSpaceId
        ? { moderation: { spaceId: msg.spaceId, patch: { sharedFoldersOff: msg.off } } }
        : EMPTY;

    case 'space-lock-state':
      return msg.spaceId === ctx.currentSpaceId
        ? {
            moderation: { spaceId: msg.spaceId, patch: { locked: msg.locked } },
            cue: msg.locked ? 'locked' : 'unlocked',
          }
        : EMPTY;

    case 'welcome': {
      const spaceId = ctx.currentSpaceId;
      if (!spaceId) return EMPTY;
      const out: SpaceSyncResult = {};

      // Fresh space-join only: a same-space room-switch welcome omits these
      // fields entirely, so `!== undefined` (not `?? null`) is what keeps an
      // ordinary room switch from wiping known banner state. A null owner is
      // never recorded: our join seeds the server from this record, so null
      // means nobody connected knew one, and erasing ours there is what offered
      // a restarted Space to whoever clicked Claim first.
      if (msg.ownerId) {
        out.ownerId = { spaceId, ownerId: msg.ownerId };
        if (seedIfOwner(ctx, msg.ownerId)) out.seed = true;
      }
      if (msg.bannerDataUrl !== undefined) out.banner = { spaceId, bannerDataUrl: msg.bannerDataUrl };
      if (msg.uiAccentColor !== undefined) out.uiAccent = { spaceId, uiAccentColor: msg.uiAccentColor };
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
      if (pending !== undefined && stillOurs) {
        out.pendingRename = { spaceId, push: pending };
      } else {
        // Spent even when dropped: left standing it would suppress every future
        // rename by whoever owns the Space now.
        if (pending !== undefined) out.pendingRename = { spaceId };
        if (msg.spaceName !== undefined && known && known.name !== msg.spaceName) {
          out.rename = { spaceId, name: msg.spaceName };
        }
      }

      const patch: SpaceModerationPatch = {};
      if (msg.bannedUsers !== undefined) patch.bannedUsers = msg.bannedUsers;
      if (msg.spaceLocked !== undefined) patch.locked = msg.spaceLocked;
      if (msg.sharedFoldersOff !== undefined) patch.sharedFoldersOff = msg.sharedFoldersOff;
      if (msg.fallbackSignalingUrls !== undefined) patch.fallbackSignalingUrls = msg.fallbackSignalingUrls;
      if (Object.keys(patch).length > 0) out.moderation = { spaceId, patch };

      return out;
    }

    default:
      return EMPTY;
  }
}
