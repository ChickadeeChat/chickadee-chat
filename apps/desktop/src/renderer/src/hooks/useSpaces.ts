import { DEFAULT_ROOMS, resolveEndpoints, type SpaceInfo, type Room } from '@chickadee/shared';
import { readSetting, writeSetting } from '../lib/settings';
import { patchSpace, readSpace } from '../lib/spaceRecord';
import { decideSpaceEdit, type SpaceEdit } from '../lib/spaceSync';
import { generateSpaceId, parseSpaceName } from '../lib/spaceOps';
import { useSetting } from './useSetting';
import { usePresence } from './usePresence';
import type { Signaling } from './useSignaling';

/** Result of a create/join attempt. `'not-found'`/`'unreachable'` only occur for new-id joins. */
export type AddSpaceResult = { ok: true } | { ok: false; reason: 'not-found' | 'unreachable' };

export interface UseSpacesResult {
  spaces: SpaceInfo[];
  currentSpaceId: string | null;
  /** The active Space's rooms, read from its record. */
  rooms: Room[];
  /** Connected, and to this Space: an owner command acts on the Space of the connection that sends it. */
  isLive: (spaceId: string) => boolean;
  switchSpace: (spaceId: string) => void;
  /** Consolidated create/join handler for the space modals. `bannerDataUrl` is create-only. */
  addSpace: (val: string, type: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string, bannerDataUrl?: string) => Promise<AddSpaceResult>;
  deleteSpace: (spaceId: string) => void;
  /** Saves an edit to a Space's record; `decideSpaceEdit` says what reaches the server, and when. */
  editSpace: (spaceId: string, edit: SpaceEdit) => void;
  /**
   * Changes the active Space's room list: saved, and sent while live. Offline
   * it is only saved, and the server's list wins on the next join; it is never
   * held for later, since a whole list pushed then would undo other members' edits.
   */
  editRooms: (change: (rooms: Room[]) => Room[]) => void;
  claimOwnership: (spaceId: string) => void;
}

const NO_ROOMS: Room[] = [];

export function useSpaces(
  signaling: Pick<Signaling, 'verifySpace' | 'send'>,
  clearRoom: () => void,
  userId: string,
): UseSpacesResult {
  const connected = usePresence((s) => s.status === 'connected');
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
      const result = await signaling.verifySpace(spaceId, resolveVerifyEndpoints(customSignalingUrl), joinSecret);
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

  const isLive = (spaceId: string): boolean => connected && spaceId === currentSpaceId;

  function editSpace(spaceId: string, edit: SpaceEdit): void {
    const space = readSpace(spaceId);
    if (!space) return;
    const { patch, send } = decideSpaceEdit(space, edit, isLive(spaceId));
    patchSpace(spaceId, patch);
    for (const message of send) signaling.send(message);
  }

  function editRooms(change: (rooms: Room[]) => Room[]): void {
    const space = readSpace(currentSpaceId);
    if (!space) return;
    const next = change(space.rooms);
    if (patchSpace(space.id, { rooms: next }) && isLive(space.id)) {
      signaling.send({ type: 'update-rooms', spaceId: space.id, rooms: next });
    }
  }

  function claimOwnership(spaceId: string): void {
    if (isLive(spaceId)) signaling.send({ type: 'claim-ownership' });
  }

  return {
    spaces,
    currentSpaceId,
    rooms,
    isLive,
    switchSpace,
    addSpace,
    deleteSpace,
    editSpace,
    editRooms,
    claimOwnership,
  };
}
