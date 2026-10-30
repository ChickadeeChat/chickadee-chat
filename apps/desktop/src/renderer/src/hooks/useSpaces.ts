import { useEffect } from 'react';
import { DEFAULT_ROOMS, resolveEndpoints, type SpaceInfo, type SpaceRoom } from '@chickadee/shared';
import { readSetting, writeSetting } from '../lib/settings';
import { newSpaceKey } from '../lib/chatCrypto';
import { SPACE_UNOPENED } from '../lib/peerBoxes';
import { sealSpaceRecord } from '../lib/spaceCipher';
import { ensureSpaceIdentityToken, readSpace, spaceJoinFields } from '../lib/spaceRecord';
import { subscribeOutbox } from '../lib/outbox';
import { switchSpace } from '../lib/spaces';
import { adoptSpaceKey, parseInviteCode } from '../lib/spaceKey';
import { generateSpaceId } from '../lib/spaceOps';
import type { SpaceVerifyResult } from '../lib/verifySpace';
import { useSetting } from './useSetting';
import type { Signaling } from './useSignaling';

/** Result of a create/join attempt. `'not-found'`/`'unreachable'` only occur for new-id joins. */
export type AddSpaceResult = { ok: true } | { ok: false; reason: Exclude<SpaceVerifyResult, 'exists'> };

export interface UseSpacesResult {
  spaces: SpaceInfo[];
  currentSpaceId: string | null;
  /** The active Space's rooms, read from its record. */
  rooms: SpaceRoom[];
  /** Consolidated create/join handler for the space modals. `bannerDataUrl` is create-only. */
  addSpace: (val: string, type: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string, bannerDataUrl?: string) => Promise<AddSpaceResult>;
}

const NO_ROOMS: SpaceRoom[] = [];

/**
 * The ordered walk (see shared/resolveEndpoints). A not-yet-known Space has no
 * backups of its own: they arrive once joined.
 */
function endpointsFor(spaceUrl: string | undefined, fallbackUrls?: readonly string[]): string[] {
  return resolveEndpoints({
    spaceUrl,
    defaultUrl: window.chickadee?.signalingUrl ?? 'ws://localhost:8080',
    fallbackUrls,
    // Backs the app default only: a pinned private Space must never fail over to it.
    defaultFallbackUrls: window.chickadee?.fallbackSignalingUrls ?? [],
  });
}

/** Also keeps the active Space's socket joined. */
export function useSpaces(
  signaling: Pick<Signaling, 'verifySpace' | 'send' | 'join' | 'leave'>,
  userId: string,
): UseSpacesResult {
  const [spaces] = useSetting('spaces');
  const [currentSpaceId] = useSetting('activeSpaceId');
  // The name reaches the server as a mirror (useProfileSync); a join needs only that there is one.
  const hasName = useSetting('displayName')[0] !== '';
  const activeSpace = spaces.find((s) => s.id === currentSpaceId);
  const rooms = activeSpace?.rooms ?? NO_ROOMS;

  // signaling.join is not idempotent: every call opens a new socket and rebuilds
  // the whole mesh. So the connection keys on the active Space's connection
  // params, never on `spaces`, which every write replaces (room edits and other
  // Spaces' edits included). Its backup servers are no such param: the walk
  // reads them from the record as it goes, so the owner's edit, synced to every
  // member, reconnects nobody.
  const spaceUrl = activeSpace?.customSignalingUrl || '';
  const joinSecret = activeSpace?.joinSecret || '';

  useEffect(() => {
    if (currentSpaceId && hasName && userId) {
      signaling.join({
        spaceId: currentSpaceId,
        userId,
        joinSecret,
        // Minted here on first join to this Space and persisted, so it's
        // available before the socket opens and on every later reconnect.
        identityToken: ensureSpaceIdentityToken(currentSpaceId),
        signalingUrls: () => {
          const space = readSpace(currentSpaceId);
          return endpointsFor(space?.customSignalingUrl, space?.fallbackSignalingUrls);
        },
        spaceFields: () => spaceJoinFields(currentSpaceId),
      });
    } else {
      signaling.leave();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSpaceId, userId, hasName, spaceUrl, joinSecret]);

  async function addSpace(val: string, type: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string, bannerDataUrl?: string): Promise<AddSpaceResult> {
    let spaceId: string;
    let spaceName: string;
    let spaceKey: string | undefined;

    if (type === 'create') {
      const name = val.trim();
      if (!name) return { ok: true };
      spaceId = generateSpaceId();
      spaceName = name;
      spaceKey = newSpaceKey();
    } else {
      ({ spaceId, spaceKey } = parseInviteCode(val));
      if (!spaceId) return { ok: true };
      // Already a known (locally-persisted) space: just switch to it; the server
      // resurrects it, seeding its room list from ours if it has none. Never gated on existence.
      // A code with a key is how a member picks up the key the owner minted later.
      const known = readSpace(spaceId);
      if (known) {
        if (spaceKey) void adoptSpaceKey(spaceId, spaceKey, userId, spaceId !== currentSpaceId);
        switchSpace(spaceId);
        return { ok: true };
      }
      // Brand-new id: confirm the server knows this space before joining,
      // so a typo'd code doesn't silently spin up a new empty space.
      const result = await signaling.verifySpace(spaceId, endpointsFor(customSignalingUrl), joinSecret);
      if (result !== 'exists') return { ok: false, reason: result };
      // Nothing in the code names the Space: its name and rooms come sealed in the welcome.
      spaceName = SPACE_UNOPENED.name!;
    }

    const newSpace: SpaceInfo = {
      id: spaceId,
      name: spaceName,
      rooms: type === 'create' ? DEFAULT_ROOMS : [],
      customSignalingUrl,
      joinSecret,
      // No `set-banner` or `claim-ownership` send: the join payload carries the
      // record's banner and owner, and handleJoin seeds both into an empty Space.
      // A joiner's key is not here: it waits for a member to vouch for it, like any pasted key.
      ...(type === 'create' ? { spaceKey, ownerId: userId, ...(bannerDataUrl ? { bannerDataUrl } : {}) } : { sealed: ['name' as const] }),
    };
    writeSetting('spaces', [...readSetting('spaces'), newSpace]);
    if (type === 'join' && spaceKey) void adoptSpaceKey(spaceId, spaceKey, userId, true);
    // Sealed before the join, which seeds a new Space's server from these boxes.
    else await sealSpaceRecord(spaceId);
    switchSpace(spaceId);
    return { ok: true };
  }

  useEffect(() => subscribeOutbox(signaling.send), [signaling.send]);

  return {
    spaces,
    currentSpaceId,
    rooms,
    addSpace,
  };
}
