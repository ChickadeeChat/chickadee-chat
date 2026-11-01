import { useEffect } from 'react';
import type { SpaceInfo, SpaceRoom } from '@chickadee/shared';
import { ensureSpaceIdentityToken, readSpace, spaceJoinFields } from '../lib/spaceRecord';
import { subscribeOutbox } from '../lib/outbox';
import { endpointsFor } from '../lib/spaces';
import { useSetting } from './useSetting';
import type { Signaling } from './useSignaling';

export interface UseSpacesResult {
  spaces: SpaceInfo[];
  currentSpaceId: string | null;
  /** The active Space's rooms, read from its record. */
  rooms: SpaceRoom[];
}

const NO_ROOMS: SpaceRoom[] = [];

/** Also keeps the active Space's socket joined. */
export function useSpaces(
  signaling: Pick<Signaling, 'send' | 'join' | 'leave'>,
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

  useEffect(() => subscribeOutbox(signaling.send), [signaling.send]);

  return {
    spaces,
    currentSpaceId,
    rooms,
  };
}
