import { useEffect, useRef } from 'react';
import { backupListWriter, joinProofMessage, type SpaceInfo, type SpaceRoom } from '@chickadee/shared';
import { identityOf } from '../lib/identity';
import { readPresence } from '../lib/presence';
import { readSetting } from '../lib/settings';
import { readSpace, spaceJoinFields } from '../lib/spaceRecord';
import { subscribeOutbox } from '../lib/outbox';
import { endpointsFor, ownHostOnLoopback, spaceEndpoint } from '../lib/spaces';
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
  signaling: Pick<Signaling, 'send' | 'join' | 'leave' | 'setMirror'>,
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
  // member, reconnects nobody. A hosted Space's address is its port, so that keys too.
  const [hostPort] = useSetting('hostPort');
  const spaceUrl = spaceEndpoint(activeSpace, hostPort) || '';
  const joinSecret = activeSpace?.joinSecret || '';

  const joinedKeyRef = useRef('');

  useEffect(() => {
    if (currentSpaceId && hasName && userId) {
      const key = JSON.stringify([currentSpaceId, userId, joinSecret]);
      const { endpoint, status } = readPresence();
      // A pin moved onto the address this connection already reached keeps the socket, since a join rebuilds every link.
      if (key === joinedKeyRef.current && spaceUrl && spaceUrl === endpoint && status === 'connected') return;
      joinedKeyRef.current = key;
      signaling.join({
        spaceId: currentSpaceId,
        userId,
        joinSecret,
        prove: (nonce, host) => identityOf(userId, readSetting('identitySeed')).sign(joinProofMessage(nonce, host, currentSpaceId)),
        signalingUrls: () => {
          const space = readSpace(currentSpaceId);
          // Once a ledger ranks hosts the owner walks to the rank-0 host like every member, or it sits alone on its own server; before, its backups are its own addresses.
          const urls = endpointsFor(spaceEndpoint(space), space && backupListWriter(space) === 'here' ? undefined : space?.fallbackSignalingUrls);
          return space?.hosted || space?.backupHost ? ownHostOnLoopback(urls) : urls;
        },
        ledgerHosts: () => readSpace(currentSpaceId)?.ledger?.hosts ?? [],
        spaceFields: () => spaceJoinFields(currentSpaceId),
      });
    } else {
      joinedKeyRef.current = '';
      signaling.leave();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSpaceId, userId, hasName, spaceUrl, joinSecret]);

  useEffect(() => subscribeOutbox(signaling.send), [signaling.send]);

  const offerFp = activeSpace?.backupHost ? readSetting('hostTls').fp : '';
  useEffect(() => signaling.setMirror('host-state', { fp: offerFp }), [offerFp, signaling.setMirror]);

  return {
    spaces,
    currentSpaceId,
    rooms,
  };
}
