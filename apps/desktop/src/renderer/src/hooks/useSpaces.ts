import { useCallback } from 'react';
import { DEFAULT_ROOMS, resolveEndpoints, type SpaceInfo, type Room } from '@chickadee/shared';
import { readSetting, writeSetting } from '../lib/settings';
import { patchSpace, readSpace } from '../lib/spaceRecord';
import { generateSpaceId, parseSpaceName } from '../lib/spaceOps';
import { useSetting } from './useSetting';

/** Result of a create/join attempt. `'not-found'`/`'unreachable'` only occur for new-id joins. */
export type AddSpaceResult = { ok: true } | { ok: false; reason: 'not-found' | 'unreachable' };

export interface UseSpacesResult {
  spaces: SpaceInfo[];
  currentSpaceId: string | null;
  /** The active Space's rooms, read from its record. */
  rooms: Room[];
  switchSpace: (spaceId: string) => void;
  /** Consolidated create/join handler for the space modals. `bannerDataUrl` is create-only. */
  addSpace: (val: string, type: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string, bannerDataUrl?: string) => Promise<AddSpaceResult>;
  deleteSpace: (spaceId: string) => void;
  /** Replaces the active Space's room list in its record. Used by createRoom/updateRoom/deleteRoom/signaling sync. */
  updateRooms: (rooms: Room[]) => void;
}

const NO_ROOMS: Room[] = [];

export function useSpaces(
  clearRoom: () => void,
  verifySpace: (
    spaceId: string,
    signalingUrls: readonly string[],
    secret?: string,
  ) => Promise<'exists' | 'not-found' | 'unreachable'>,
  userId: string,
): UseSpacesResult {
  /**
   * Endpoints to probe for a not-yet-known Space. Mirrors the live connection's
   * ordering (see shared/resolveEndpoints): a pinned URL replaces the default
   * rather than preceding it, and the env fallbacks follow — so a Space that
   * only exists on a backup during an outage is still found.
   *
   * A Space's OWN backup list can't contribute here by definition: this runs
   * before the Space is known, and that list only arrives once joined. The env
   * var is the only fallback available at this point, which is exactly the
   * scenario it exists for.
   */
  function resolveVerifyEndpoints(customSignalingUrl?: string): string[] {
    return resolveEndpoints({
      spaceUrl: customSignalingUrl,
      defaultUrl: window.chickadee?.signalingUrl ?? 'ws://localhost:8080',
      fallbackUrls: window.chickadee?.fallbackSignalingUrls ?? [],
    });
  }

  const [spaces] = useSetting('spaces');
  const [currentSpaceId] = useSetting('activeSpaceId');
  const rooms = spaces.find((s) => s.id === currentSpaceId)?.rooms ?? NO_ROOMS;

  // `null` is the no-Space state: connected nowhere, with the space menu open.
  // Not exposed on the result type — the only way in is leaving the active Space.
  function switchSpace(spaceId: string | null): void {
    clearRoom();
    writeSetting('activeSpaceId', spaceId);
  }

  async function addSpace(val: string, type: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string, bannerDataUrl?: string): Promise<AddSpaceResult> {
    let spaceId: string;
    let spaceName: string;

    if (type === 'create') {
      const name = val.trim();
      if (!name) return { ok: true };
      spaceId = generateSpaceId(name);
      spaceName = name;
    } else {
      spaceId = val.trim();
      if (!spaceId) return { ok: true };
      // Already a known (locally-persisted) space — just switch to it; the server
      // resurrects it, seeding its room list from ours if it has none. Never gated on existence.
      if (readSpace(spaceId)) {
        switchSpace(spaceId);
        return { ok: true };
      }
      // Brand-new id: confirm someone is actually in this space before joining,
      // so a typo'd code doesn't silently spin up a new empty space.
      const result = await verifySpace(spaceId, resolveVerifyEndpoints(customSignalingUrl), joinSecret);
      if (result !== 'exists') return { ok: false, reason: result };
      spaceName = parseSpaceName(spaceId);
    }

    const newSpace: SpaceInfo = {
      id: spaceId,
      name: spaceName,
      rooms: DEFAULT_ROOMS,
      customSignalingUrl,
      joinSecret,
      // No `set-banner` or `claim-ownership` send: the join payload carries the
      // record's banner and owner, and handleJoin seeds both into an empty Space.
      ...(type === 'create' ? { ownerId: userId, ...(bannerDataUrl ? { bannerDataUrl } : {}) } : {}),
    };
    writeSetting('spaces', [...readSetting('spaces'), newSpace]);
    switchSpace(spaceId);
    return { ok: true };
  }

  // Removal is local-only either way (the server is in-memory and other
  // members' persisted lists resurrect the Space) — confirmation happens
  // inline in the space banner before this is ever called.
  //
  // Leaving the active Space lands in the no-Space state even when others
  // remain: joining opens a socket and rebuilds the mesh, so it stays something
  // the user does deliberately from the space menu, never a side effect of
  // leaving somewhere else.
  function deleteSpace(spaceId: string): void {
    const token = readSpace(spaceId)?.identityToken;
    if (token) {
      writeSetting('removedSpaceIdentityTokens', { ...readSetting('removedSpaceIdentityTokens'), [spaceId]: token });
    }
    writeSetting('spaces', readSetting('spaces').filter((s) => s.id !== spaceId));
    // A Space added back later must not come back already sharing a folder.
    const { [spaceId]: sharedHere, ...sharedElsewhere } = readSetting('sharedFolderSpaces');
    if (sharedHere) writeSetting('sharedFolderSpaces', sharedElsewhere);

    if (spaceId === currentSpaceId) switchSpace(null);
  }

  const updateRooms = useCallback((nextRooms: Room[]): void => {
    const active = readSetting('activeSpaceId');
    if (active) patchSpace(active, { rooms: nextRooms });
  }, []);

  return {
    spaces,
    currentSpaceId,
    rooms,
    switchSpace,
    addSpace,
    deleteSpace,
    updateRooms,
  };
}
