import type { BannedUser, ServerMessage, SpaceInfo } from '@chickadee/shared';
import type { SfxType } from './sfx';

/**
 * Reduces the Space-scoped server messages into what the local Space record
 * should become, plus the handful of things that must happen alongside it.
 *
 * This is the Space half of what `applyPresenceUpdate` does for the Peer half:
 * both read the same wire, and both must stay pure so the cases that only
 * appear across a server restart or an offline window are reachable from a
 * test. Five message types are handled on BOTH sides — the presence reducer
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
  /**
   * Take ownership back after a server restart dropped the record while we are
   * still the locally-recorded owner. Uncontested: first-claim-wins is already
   * the trust model and nobody else has claimed it.
   */
  claimOwnership?: boolean;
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

export function decideSpaceSync(msg: ServerMessage, ctx: SpaceSyncContext): SpaceSyncResult {
  switch (msg.type) {
    case 'space-renamed':
      return ctx.findSpace(msg.spaceId)
        ? { rename: { spaceId: msg.spaceId, name: msg.newSpaceName } }
        : EMPTY;

    case 'owner-state': {
      const out: SpaceSyncResult = { ownerId: { spaceId: msg.spaceId, ownerId: msg.ownerId } };
      // A real transfer-in, not our own creation or reclaim confirming: the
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
      // only returns us to the lobby.
      return msg.scope === 'room'
        ? { cue: 'kicked', roomKickNotice: 'You were removed from the room.' }
        : { cue: 'kicked' };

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
      // ordinary room switch from wiping known owner/banner state.
      if (msg.ownerId !== undefined) {
        if (msg.ownerId === null && ctx.findSpace(spaceId)?.ownerId === ctx.userId) {
          out.claimOwnership = true;
        } else {
          out.ownerId = { spaceId, ownerId: msg.ownerId };
          if (seedIfOwner(ctx, msg.ownerId)) out.seed = true;
        }
      }
      if (msg.bannerDataUrl !== undefined) out.banner = { spaceId, bannerDataUrl: msg.bannerDataUrl };
      if (msg.uiAccentColor !== undefined) out.uiAccent = { spaceId, uiAccentColor: msg.uiAccentColor };
      // The one re-sync path for a rename we were offline for: the broadcast
      // reached only the sockets open at the time. Same omit-means-keep rule,
      // so a Space the server has no name record for keeps ours.
      const known = ctx.findSpace(spaceId);
      if (msg.spaceName !== undefined && known && known.name !== msg.spaceName) {
        out.rename = { spaceId, name: msg.spaceName };
      }

      const patch: SpaceModerationPatch = {};
      if (msg.bannedUsers !== undefined) patch.bannedUsers = msg.bannedUsers;
      if (msg.spaceLocked !== undefined) patch.locked = msg.spaceLocked;
      if (msg.fallbackSignalingUrls !== undefined) patch.fallbackSignalingUrls = msg.fallbackSignalingUrls;
      if (Object.keys(patch).length > 0) out.moderation = { spaceId, patch };

      return out;
    }

    default:
      return EMPTY;
  }
}
