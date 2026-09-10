import { useCallback, useState } from 'react';
import { DEFAULT_ROOMS, mergeImportedSpaces, resolveEndpoints, type BannedUser, type SpaceInfo, type Room } from '@chickadee/shared';
import { store } from '../lib/settings';
import { generateSpaceId, parseSpaceName } from '../lib/spaceOps';

/** Result of a create/join attempt. `'not-found'`/`'unreachable'` only occur for new-id joins. */
export type AddSpaceResult = { ok: true } | { ok: false; reason: 'not-found' | 'unreachable' };

export interface UseSpacesResult {
  spaces: SpaceInfo[];
  currentSpaceId: string | null;
  rooms: Room[];
  switchSpace: (spaceId: string) => void;
  /** Consolidated create/join handler for the space modals. */
  addSpace: (val: string, type: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string) => Promise<AddSpaceResult>;
  deleteSpace: (spaceId: string) => void;
  initFirstSpace: (val: string, action: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string) => Promise<AddSpaceResult>;
  /** Updates settings for an existing space (supports renaming; the space id/invite code never changes). */
  updateSpaceSettings: (spaceId: string, name: string, customSignalingUrl: string, joinSecret: string) => void;
  /** Updates room list in state + persisted store. Used by createRoom/renameRoom/removeRoom/signaling sync. */
  updateRooms: (rooms: Room[]) => void;
  /** Applies a Space banner update (from a live `banner-state`/`welcome`, or a local owner edit) to state + persisted store. */
  updateSpaceBanner: (spaceId: string, bannerDataUrl: string | null) => void;
  /** Applies a Space UI accent color update (from a live `space-ui-accent-state`/`welcome`, or a local owner edit) to state + persisted store. */
  updateSpaceUiAccent: (spaceId: string, uiAccentColor: string | null) => void;
  /** Marks a rename that never reached the server, for `useSpaceSync` to push on the next welcome. `null` clears it. */
  setPendingSpaceName: (spaceId: string, name: string | null) => void;
  /** Applies a Space owner update (from a live `owner-state`/`welcome`) to state + persisted store. */
  updateSpaceOwnerId: (spaceId: string, ownerId: string | null) => void;
  /**
   * Applies a Space moderation update (`ban-state`/`space-lock-state`/`welcome`
   * fields) to state + persisted store. Every member persists these — that's
   * what lets a (possibly newly transferred) owner re-seed the server after a
   * restart via `seed-moderation`.
   */
  updateSpaceModeration: (
    spaceId: string,
    patch: { bannedUsers?: BannedUser[]; locked?: boolean; fallbackSignalingUrls?: string[] },
  ) => void;
  /**
   * This Space's per-space identity token, minted + persisted on first call.
   * Synchronous so the join effect can put it on the wire in the same tick.
   */
  ensureSpaceIdentityToken: (spaceId: string) => string;
  /** Restores Spaces from a settings backup — a union by id, the local record (and its token) winning. */
  importSpaces: (imported: SpaceInfo[]) => void;
  /** Set right after creating a brand-new space, so the app can auto-send `claim-ownership` once connected. */
  pendingOwnerClaimSpaceId: string | null;
  clearPendingOwnerClaim: () => void;
}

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

  const [spaces, setSpaces] = useState<SpaceInfo[]>(() => store.getSpaces());
  const [currentSpaceId, setCurrentSpaceId] = useState<string | null>(() => store.getActiveSpaceId());
  const [rooms, setRooms] = useState<Room[]>(() => store.getRooms());
  const [pendingOwnerClaimSpaceId, setPendingOwnerClaimSpaceId] = useState<string | null>(null);
  const clearPendingOwnerClaim = useCallback(() => setPendingOwnerClaimSpaceId(null), []);

  function switchSpace(spaceId: string): void {
    clearRoom();
    store.setActiveSpaceId(spaceId);
    setCurrentSpaceId(spaceId);
    const active = store.getSpaces().find((s) => s.id === spaceId);
    setRooms(active ? active.rooms : []);
  }

  async function addSpace(val: string, type: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string): Promise<AddSpaceResult> {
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
      // resurrects it from our local room list. Never gated on existence.
      if (spaces.some((s) => s.id === spaceId)) {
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
      ...(type === 'create' ? { ownerId: userId } : {}),
    };
    const nextSpaces = [...spaces, newSpace];
    store.setSpaces(nextSpaces);
    setSpaces(nextSpaces);
    switchSpace(spaceId);
    if (type === 'create') setPendingOwnerClaimSpaceId(spaceId);
    return { ok: true };
  }

  // Removal is local-only either way (the server is in-memory and other
  // members' persisted lists resurrect the Space) — confirmation happens
  // inline in the space banner before this is ever called.
  function deleteSpace(spaceId: string): void {
    const nextSpaces = spaces.filter((s) => s.id !== spaceId);
    store.setSpaces(nextSpaces);
    setSpaces(nextSpaces);

    if (spaceId === currentSpaceId) {
      if (nextSpaces.length > 0) {
        switchSpace(nextSpaces[0].id);
      } else {
        clearRoom();
        store.setActiveSpaceId(null);
        setCurrentSpaceId(null);
        setRooms([]);
      }
    }
  }

  async function initFirstSpace(val: string, action: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string): Promise<AddSpaceResult> {
    let spaceId = val;
    let spaceName = val;
    if (action === 'create') {
      spaceId = generateSpaceId(val);
    } else {
      // First-run join by invite code: gate on the space actually being live.
      const result = await verifySpace(spaceId, resolveVerifyEndpoints(customSignalingUrl), joinSecret);
      if (result !== 'exists') return { ok: false, reason: result };
      spaceName = parseSpaceName(val);
    }
    const newSpace: SpaceInfo = {
      id: spaceId,
      name: spaceName,
      rooms: DEFAULT_ROOMS,
      customSignalingUrl,
      joinSecret,
      ...(action === 'create' ? { ownerId: userId } : {}),
    };
    store.setSpaces([newSpace]);
    store.setActiveSpaceId(spaceId);
    setSpaces([newSpace]);
    setCurrentSpaceId(spaceId);
    setRooms(DEFAULT_ROOMS);
    if (action === 'create') setPendingOwnerClaimSpaceId(spaceId);
    return { ok: true };
  }

  const updateRooms = useCallback((nextRooms: Room[]): void => {
    setRooms(nextRooms);
    store.setRooms(nextRooms);
  }, []);

  /**
   * Functional, like every other per-Space patcher here, and that is
   * load-bearing rather than style: a `welcome` can deliver a rename alongside
   * an owner, a banner and a UI accent, which all land in one batch. Mapping a
   * closure-captured `spaces` and replacing the whole array discarded whichever
   * of those had already been queued — on disk as well as in state.
   */
  const updateSpaceSettings = useCallback((spaceId: string, name: string, customSignalingUrl: string, joinSecret: string): void => {
    setSpaces((prev) => {
      const next = prev.map((s) =>
        s.id === spaceId ? { ...s, name: name.trim(), customSignalingUrl, joinSecret } : s,
      );
      store.setSpaces(next);
      return next;
    });
  }, []);

  const updateSpaceBanner = useCallback((spaceId: string, bannerDataUrl: string | null): void => {
    setSpaces((prev) => {
      const next = prev.map((s) => (s.id === spaceId ? { ...s, bannerDataUrl } : s));
      store.setSpaces(next);
      return next;
    });
  }, []);

  /** `null` DELETES the key rather than writing undefined, which would serialize into the settings JSON. */
  const setPendingSpaceName = useCallback((spaceId: string, name: string | null): void => {
    setSpaces((prev) => {
      const next = prev.map((s) => {
        if (s.id !== spaceId) return s;
        if (name === null) {
          const { pendingName: _drop, ...rest } = s;
          return rest;
        }
        return { ...s, pendingName: name };
      });
      store.setSpaces(next);
      return next;
    });
  }, []);

  const updateSpaceUiAccent = useCallback((spaceId: string, uiAccentColor: string | null): void => {
    setSpaces((prev) => {
      const next = prev.map((s) => (s.id === spaceId ? { ...s, uiAccentColor } : s));
      store.setSpaces(next);
      return next;
    });
  }, []);

  const updateSpaceOwnerId = useCallback((spaceId: string, ownerId: string | null): void => {
    setSpaces((prev) => {
      const next = prev.map((s) => (s.id === spaceId ? { ...s, ownerId } : s));
      store.setSpaces(next);
      return next;
    });
  }, []);

  /**
   * This Space's identity token, minting and persisting one on first use.
   *
   * Synchronous by necessity: the caller is the join effect, which needs the
   * token in the same tick to put it on the wire — waiting a render for
   * setSpaces to land would send the first join unauthenticated and bind the
   * userId to an empty token. Reads through `store.getSpaces()` rather than the
   * `spaces` state for the same reason: `persist` updates the store cache
   * synchronously, so back-to-back calls can't mint two different tokens for
   * one Space (which would lock the user out of their own binding).
   */
  const ensureSpaceIdentityToken = useCallback((spaceId: string): string => {
    const persisted = store.getSpaces().find((s) => s.id === spaceId);
    if (persisted?.identityToken) return persisted.identityToken;
    const token = crypto.randomUUID();
    store.setSpaces(store.getSpaces().map((s) => (s.id === spaceId ? { ...s, identityToken: token } : s)));
    setSpaces((prev) => prev.map((s) => (s.id === spaceId ? { ...s, identityToken: token } : s)));
    return token;
  }, []);

  const updateSpaceModeration = useCallback((
    spaceId: string,
    patch: { bannedUsers?: BannedUser[]; locked?: boolean; fallbackSignalingUrls?: string[] },
  ): void => {
    setSpaces((prev) => {
      const next = prev.map((s) => (s.id === spaceId ? { ...s, ...patch } : s));
      store.setSpaces(next);
      return next;
    });
  }, []);

  /**
   * The local record wins on overlap because it is fresher and holds THIS
   * machine's identityToken, which a backup never carries: replacing it would
   * re-mint a token, present it against the server's existing binding, and deny
   * the user their own Space until that server restarts.
   */
  const importSpaces = useCallback((imported: SpaceInfo[]) => {
    setSpaces((prev) => {
      const next = mergeImportedSpaces(prev, imported);
      store.setSpaces(next);
      return next;
    });
  }, []);

  return {
    spaces,
    currentSpaceId,
    rooms,
    switchSpace,
    addSpace,
    deleteSpace,
    initFirstSpace,
    updateRooms,
    updateSpaceSettings,
    updateSpaceBanner,
    updateSpaceUiAccent,
    setPendingSpaceName,
    updateSpaceOwnerId,
    updateSpaceModeration,
    ensureSpaceIdentityToken,
    importSpaces,
    pendingOwnerClaimSpaceId,
    clearPendingOwnerClaim,
  };
}
