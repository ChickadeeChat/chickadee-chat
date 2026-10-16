import type { SharedFolderAudience, SpacePresence } from '@chickadee/shared';
import { appearsOnline } from './presence';

/** File jobs uploading at once, across every requester. */
export const SERVE_CONCURRENCY = 2;
/** Catalog sends are small and get their own slots, so browsing never waits behind a download. */
export const CATALOG_CONCURRENCY = 2;
/** Past this a request is declined `busy`: a place in a long queue would outlast the requester's watchdog. */
export const MAX_QUEUED_SERVES = 8;
/** Per requester. An open browser's conditional refresh costs two a minute. */
export const CATALOG_REQUESTS_PER_MINUTE = 12;
/** The requester's watchdog: a host this long without answering, signaling or sending ends that catalog or chunk. */
export const REQUEST_IDLE_TIMEOUT_MS = 45_000;

export type ServeVerdict = 'ok' | 'denied' | 'off';

/** The store does not validate on read, so an unknown value means Off. */
export function audienceFor(spaces: unknown, spaceId: string | null): SharedFolderAudience | undefined {
  if (!spaceId || !spaces || typeof spaces !== 'object') return undefined;
  const value = (spaces as Record<string, unknown>)[spaceId];
  return value === 'everyone' || value === 'trusted' ? value : undefined;
}

/** The store does not validate on read either. */
export function trustedViewerIds(viewers: unknown): Set<string> {
  if (!Array.isArray(viewers)) return new Set();
  return new Set(
    viewers.flatMap((v) => (v && typeof (v as { userId?: unknown }).userId === 'string' ? [(v as { userId: string }).userId] : [])),
  );
}

/**
 * Whether a requester may pull right now. Asked on every request and again
 * whenever an input changes, which is what makes removing a Trusted Folder
 * Viewer cancel a download already running.
 */
export function authorizeRequester(input: {
  /** Sharing is on and main reports the folder ready. */
  live: boolean;
  spaceOff: boolean;
  audience: SharedFolderAudience | undefined;
  trustedViewers: ReadonlySet<string>;
  requesterUserId: string;
}): ServeVerdict {
  if (!input.live || input.spaceOff || !input.audience) return 'off';
  if (input.audience === 'trusted' && !input.trustedViewers.has(input.requesterUserId)) return 'denied';
  return 'ok';
}

/** Everything this client's share rests on, decided once for every consumer. */
export interface ShareHost {
  /** Sharing is on and main reports the folder ready. */
  live: boolean;
  /** The Space this client is in, and the only one whose owner switch it knows. */
  spaceId: string | null;
  spaceName: string | undefined;
  spaceOff: boolean;
  /** `sharedFolderSpaces`, kept for a grant made in another Space. */
  spaces: unknown;
  /** Who may browse in this Space right now; undefined = nobody. */
  audience: SharedFolderAudience | undefined;
  trusted: ReadonlySet<string>;
}

export function shareHost(input: {
  enabled: boolean;
  ready: boolean;
  spaceId: string | null;
  spaceName: string | undefined;
  spaceOff: boolean;
  spaces: unknown;
  viewers: unknown;
}): ShareHost {
  const live = input.enabled && input.ready;
  return {
    live,
    spaceId: input.spaceId,
    spaceName: input.spaceName,
    spaceOff: input.spaceOff,
    spaces: input.spaces,
    audience: live && !input.spaceOff ? audienceFor(input.spaces, input.spaceId) : undefined,
    trusted: trustedViewerIds(input.viewers),
  };
}

export function shareLabel(host: ShareHost): string | undefined {
  if (host.audience === 'everyone') return `Sharing your folder with everyone in ${host.spaceName ?? 'this Space'}`;
  if (host.audience !== 'trusted') return undefined;
  const n = host.trusted.size;
  return `Sharing your folder with ${n} Trusted Folder Viewer${n === 1 ? '' : 's'}`;
}

/** A grant names the Space it was made in, which may no longer be this one. */
export function authorizeGrant(host: ShareHost, grant: { userId: string; spaceId: string | null }): ServeVerdict {
  return authorizeRequester({
    live: host.live,
    // The switch is only known for the Space this client is connected to.
    spaceOff: host.spaceOff && grant.spaceId === host.spaceId,
    audience: audienceFor(host.spaces, grant.spaceId),
    trustedViewers: host.trusted,
    requesterUserId: grant.userId,
  });
}

/**
 * The online Trusted Folder Viewers who should hold a notice, by session id,
 * plus a signature to key an effect on: presence arrays are rebuilt on every
 * status flip, which must not re-send anything.
 */
export function noticeTargets(
  presence: SpacePresence[],
  selfUserId: string,
  trustedViewers: ReadonlySet<string>,
): { sessionIds: string[]; key: string } {
  const sessionIds = presence
    .filter((p) => p.leftAt === undefined && p.peer.userId !== selfUserId && trustedViewers.has(p.peer.userId))
    .map((p) => p.peer.id)
    .sort();
  return { sessionIds, key: sessionIds.join(',') };
}

/**
 * Whose folders this client may browse: everyone sharing with the whole Space
 * (presence) plus the hosts whose notice granted it, by their current session.
 */
export function browsableUserIds(
  presence: SpacePresence[],
  selfUserId: string,
  granted: ReadonlySet<string>,
  spaceOff: boolean,
  currentRoomId: string | null,
): Set<string> {
  const ids = new Set<string>();
  if (spaceOff) return ids;
  for (const p of presence) {
    if (!appearsOnline(p, currentRoomId) || p.peer.userId === selfUserId) continue;
    if (p.peer.sharedFolder || granted.has(p.peer.id)) ids.add(p.peer.userId);
  }
  return ids;
}

export interface RateWindow {
  count: number;
  resetAt: number;
}

/** Charges one catalog request to a requester; false = over the per-minute budget. */
export function takeCatalogSlot(ledger: Map<string, RateWindow>, userId: string, now: number): boolean {
  let window = ledger.get(userId);
  if (!window || now >= window.resetAt) {
    window = { count: 0, resetAt: now + 60_000 };
    ledger.set(userId, window);
  }
  window.count += 1;
  return window.count <= CATALOG_REQUESTS_PER_MINUTE;
}
