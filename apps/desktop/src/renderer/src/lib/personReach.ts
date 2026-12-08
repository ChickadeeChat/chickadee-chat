import { useMemo, useSyncExternalStore } from 'react';
import type { PeerId } from '@chickadee/shared';
import { useSetting } from '../hooks/useSetting';
import { readFolderGrants, subscribeFolderGrants } from './folderGrants';
import type { SeenSpacePresence } from './peerBoxes';
import type { PersonReach } from './personActions';
import { readPresence, subscribePresence } from './presence';
import { store } from './settings';
import { readShareHost, subscribeShareHost } from './sharedFolderHost';
import { browsableUserIds } from './sharedFolderPolicy';
import { directLinkSummary, onLinkVerdicts } from './spaceCipher';

// The one answer for the USERS row, the user menu, the folder browser and the tiles: each asks for one person
// and reads a primitive, so a speaking edge, which keeps the roster, re-renders nobody.

const LINK = 1;
const WHISPER = 2;
const BROWSE = 4;

function subscribe(listener: () => void): () => void {
  const stops = [subscribePresence(listener), onLinkVerdicts(listener), subscribeFolderGrants(listener), subscribeShareHost(listener)];
  return () => stops.forEach((stop) => stop());
}

let browsableCache: { roster: unknown; grants: unknown; spaceOff: boolean; ids: ReadonlySet<string> } | null = null;

function browsable(roster: SeenSpacePresence[]): ReadonlySet<string> {
  const grants = readFolderGrants();
  const { spaceOff } = readShareHost();
  const hit = browsableCache;
  if (hit && hit.roster === roster && hit.grants === grants && hit.spaceOff === spaceOff) return hit.ids;
  const ids = browsableUserIds(roster, store.getUserId(), grants, spaceOff);
  browsableCache = { roster, grants, spaceOff, ids };
  return ids;
}

function bits(userId: string): number {
  const { spacePresence } = readPresence();
  const link = directLinkSummary(spacePresence);
  if (!link.linkable.has(userId)) return 0;
  return LINK | (link.whisperable.has(userId) ? WHISPER : 0) | (browsable(spacePresence).has(userId) ? BROWSE : 0);
}

/** What we can do with one person: whisper (needs Chat and Allow whispers on), link, and browse their folder (over a link). */
export function usePersonReach(userId: string): PersonReach {
  const mask = useSyncExternalStore(subscribe, () => bits(userId));
  const [chatEnabled] = useSetting('chatEnabled');
  const [whispersEnabled] = useSetting('whispersEnabled');
  return useMemo(
    () => ({
      linkable: (mask & LINK) !== 0,
      whisperable: (mask & WHISPER) !== 0 && chatEnabled && whispersEnabled,
      browsable: (mask & BROWSE) !== 0,
    }),
    [mask, chatEnabled, whispersEnabled],
  );
}

/** Which side of a session a missing Space key is on, if any. */
export function useKeyGate(peerId: PeerId): 'ours' | 'theirs' | undefined {
  return useSyncExternalStore(subscribe, () => directLinkSummary(readPresence().spacePresence).gates.get(peerId));
}
