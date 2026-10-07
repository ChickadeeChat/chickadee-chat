import { useEffect, useMemo } from 'react';
import { DEFAULT_ROOMS, freshEndpointPreference, resolveEndpoints, type SpaceInfo, type Room } from '@chickadee/shared';
import { leaveRoom } from '../lib/currentRoom';
import { readSetting, store, writeSetting } from '../lib/settings';
import { newSpaceKey } from '../lib/chatCrypto';
import { ensureSpaceIdentityToken, parseInviteCode, patchSpace, readSpace, spaceJoinFields } from '../lib/spaceRecord';
import { adoptSpaceKey } from '../lib/spaceKey';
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
const NO_FALLBACKS: string[] = [];

/** Also keeps the active Space's socket joined. */
export function useSpaces(
  signaling: Pick<Signaling, 'verifySpace' | 'send' | 'join' | 'leave'>,
  userId: string,
): UseSpacesResult {
  const connected = usePresence((s) => s.status === 'connected');
  const liveEndpoint = usePresence((s) => (s.status === 'connected' ? s.endpoint : null));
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
  // The name reaches the server as a mirror (useProfileSync); a join needs only that there is one.
  const hasName = useSetting('displayName')[0] !== '';
  const activeSpace = spaces.find((s) => s.id === currentSpaceId);
  const rooms = activeSpace?.rooms ?? NO_ROOMS;

  // signaling.join is not idempotent: every call opens a new socket and rebuilds
  // the whole mesh. So the connection keys on the active Space's connection
  // params, never on `spaces`, which every write replaces (room edits and other
  // Spaces' edits included).
  const spaceUrl = activeSpace?.customSignalingUrl || '';
  const joinSecret = activeSpace?.joinSecret || '';
  // The Space's own backup servers, owner-managed and synced to every member, so
  // the whole group walks the same list. Keyed by signature: the array is new on
  // every record write.
  const fallbacks = activeSpace?.fallbackSignalingUrls ?? NO_FALLBACKS;
  const fallbacksKey = fallbacks.join('|');
  const endpoints = useMemo(
    () =>
      resolveEndpoints({
        spaceUrl,
        defaultUrl: window.chickadee?.signalingUrl ?? 'ws://localhost:8080',
        // The Space's synced list first, then the env escape hatch: the latter is
        // the one that still works with no server reachable at all (a .env beside
        // the exe), so it belongs last but must never be dropped.
        fallbackUrls: [...fallbacks, ...(window.chickadee?.fallbackSignalingUrls ?? [])],
        // Read imperatively, not as a dep: persisting a new last-known-good must
        // not recompute this list and reconnect the call that just succeeded.
        preferredUrl: currentSpaceId ? freshEndpointPreference(store.getLastGoodSignalingUrl(currentSpaceId), Date.now()) : '',
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spaceUrl, fallbacksKey, currentSpaceId],
  );
  const endpointsKey = endpoints.join('|');

  useEffect(() => {
    if (currentSpaceId && hasName && userId) {
      signaling.join({
        spaceId: currentSpaceId,
        userId,
        joinSecret,
        // Minted here on first join to this Space and persisted, so it's
        // available before the socket opens and on every later reconnect.
        identityToken: ensureSpaceIdentityToken(currentSpaceId),
        signalingUrls: endpoints,
        spaceFields: () => spaceJoinFields(currentSpaceId),
      });
    } else {
      signaling.leave();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSpaceId, userId, hasName, endpointsKey, joinSecret]);

  // Remember which endpoint actually worked, per Space, so relaunching during an
  // outage starts from it instead of walking a primary already known to be down.
  // Never written into customSignalingUrl: that is a connection param, so writing
  // it here would tear down the mesh on every failover.
  useEffect(() => {
    if (liveEndpoint && currentSpaceId) store.setLastGoodSignalingUrl(currentSpaceId, liveEndpoint);
  }, [liveEndpoint, currentSpaceId]);

  // `null` is the no-Space state: connected nowhere, with the space menu open.
  // Not exposed on the result type — the only way in is leaving the active Space.
  function switchSpace(spaceId: string | null): void {
    leaveRoom();
    writeSetting('activeSpaceId', spaceId);
  }

  async function addSpace(val: string, type: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string, bannerDataUrl?: string): Promise<AddSpaceResult> {
    let spaceId: string;
    let spaceName: string;
    let spaceKey: string | undefined;

    if (type === 'create') {
      const name = val.trim();
      if (!name) return { ok: true };
      spaceId = generateSpaceId(name);
      spaceName = name;
      spaceKey = newSpaceKey();
    } else {
      ({ spaceId, spaceKey } = parseInviteCode(val));
      if (!spaceId) return { ok: true };
      // Already a known (locally-persisted) space — just switch to it; the server
      // resurrects it, seeding its room list from ours if it has none. Never gated on existence.
      // A code with a key is how a member picks up the key the owner minted later.
      const known = readSpace(spaceId);
      if (known) {
        if (spaceKey && spaceKey !== known.spaceKey) void adoptSpaceKey(spaceId, spaceKey, userId, spaceId !== currentSpaceId);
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
      // A joiner's key is not here: it waits for a member to vouch for it, like any pasted key.
      ...(type === 'create' ? { spaceKey, ownerId: userId, ...(bannerDataUrl ? { bannerDataUrl } : {}) } : {}),
    };
    writeSetting('spaces', [...readSetting('spaces'), newSpace]);
    if (type === 'join' && spaceKey) void adoptSpaceKey(spaceId, spaceKey, userId, true);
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
