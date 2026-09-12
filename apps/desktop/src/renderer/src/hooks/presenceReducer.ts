import {
  PEER_MIRRORS,
  isPeerMirror,
  type Peer,
  type ServerMessage,
} from '@chickadee/shared';
import type { SignalingState } from './useSignaling';

/**
 * The pure presence reducer. Type-only import from useSignaling, so the cycle
 * erases at build time and the runtime edge runs one way: the hook imports this.
 *
 * Keep it pure — usePeerMesh, usePresenceEvents and useSoundboardFetch all key
 * effects off values this returns, and several of them documented traps depend
 * on it rebuilding `peers` predictably.
 */

/** The reset point: every terminal status and a fresh connect return to this. */
export const INITIAL: SignalingState = {
  status: 'idle',
  selfId: null,
  peers: [],
  error: null,
  rooms: [],
  spacePresence: [],
  spotlightHolderId: null,
  spotlightKind: null,
  moderatorId: null,
  mutedSoundboards: [],
  roomSoundboardOff: false,
  lockedRooms: [],
  spaceLocked: false,
  bannedUsers: [],
  spaceFallbackUrls: [],
  endpoint: '',
  usingFallback: false,
};

function joinDeniedMessage(
  reason: 'banned' | 'space-locked' | 'room-locked' | 'identity-conflict' | 'space-full',
): string {
  switch (reason) {
    case 'banned':
      return 'You are banned from this Space.';
    case 'space-locked':
      return 'This Space is locked.';
    case 'room-locked':
      return 'That room is locked.';
    case 'space-full':
      return 'This Space is full. Try again once someone leaves.';
    case 'identity-conflict':
      // Realistically either another of your own devices/sessions holds the
      // binding, or someone claimed your userId while the server had no record
      // of it (see spaceIdentities' restart caveat). Say what to actually do.
      return 'Another session is already using your identity in this Space. Close it and retry. If this persists, reset your identity in Settings.';
  }
}

/**
 * Apply a `space-delta` mirror: PATCH the named fields rather than replacing the
 * SpacePresence, so a delta can't clobber a newer avatar or room that the
 * full-update path just delivered. An unknown userId has no entry to patch,
 * which is a no-op by construction.
 */
function patchSpacePeer(state: SignalingState, userId: string, fields: Partial<Peer>): SignalingState {
  const idx = state.spacePresence.findIndex((p) => p.peer.userId === userId);
  if (idx < 0) return state;
  const next = [...state.spacePresence];
  const entry = next[idx];
  next[idx] = { ...entry, peer: { ...entry.peer, ...fields } };
  return { ...state, spacePresence: next };
}

/** Pure reducer: maps an inbound server message to a new SignalingState. Exported for unit tests. */
export function applyPresenceUpdate(state: SignalingState, msg: ServerMessage): SignalingState {
  if (isPeerMirror(msg)) {
    // PEER_MIRRORS is keyed by message type, so TypeScript can't correlate the
    // narrowed `msg` with the entry it selects. One cast here beats the eleven
    // hand-written cases this replaced.
    const patch = (PEER_MIRRORS[msg.type].patch as (m: typeof msg) => Partial<Peer>)(msg);
    return {
      ...state,
      peers: state.peers.map((p) => (p.id === msg.from ? { ...p, ...patch } : p)),
    };
  }
  switch (msg.type) {
    case 'welcome':
      return {
        ...state,
        status: 'connected',
        error: null,
        selfId: msg.selfId,
        peers: msg.peers,
        rooms: msg.rooms || state.rooms,
        spotlightHolderId: msg.spotlightHolderId ?? null,
        spotlightKind: msg.spotlightKind ?? null,
        // Room-scoped like the spotlight: absent (lobby welcome) = no moderator.
        moderatorId: msg.moderatorId ?? null,
        // Room-scoped too, so a lobby welcome clears them rather than keeping
        // the state of the room just left.
        mutedSoundboards: msg.mutedSoundboards ?? [],
        roomSoundboardOff: msg.roomSoundboardOff ?? false,
        // Space-scoped: omitted on a room-switch welcome, so omit-means-keep.
        lockedRooms: msg.lockedRooms ?? state.lockedRooms,
        spaceLocked: msg.spaceLocked ?? state.spaceLocked,
        bannedUsers: msg.bannedUsers ?? state.bannedUsers,
        spaceFallbackUrls: msg.fallbackSignalingUrls ?? state.spaceFallbackUrls,
      };
    case 'space-presence':
      return { ...state, spacePresence: msg.presence };
    case 'space-peer-update': {
      const idx = state.spacePresence.findIndex((p) => p.peer.userId === msg.presence.peer.userId);
      if (idx >= 0) {
        const next = [...state.spacePresence];
        next[idx] = msg.presence;
        return { ...state, spacePresence: next };
      }
      return { ...state, spacePresence: [...state.spacePresence, msg.presence] };
    }
    case 'space-peer-status':
      return patchSpacePeer(state, msg.userId, {
        status: msg.status,
        customStatus: msg.customStatus ?? null,
      });
    case 'space-peer-soundboard':
      return patchSpacePeer(state, msg.userId, { soundboardClips: msg.clips });
    case 'space-peer-remove':
      return {
        ...state,
        spacePresence: state.spacePresence.filter((p) => p.peer.userId !== msg.userId),
      };
    case 'rooms-updated':
      return { ...state, rooms: msg.rooms };
    case 'peer-joined':
      return state.peers.some((p) => p.id === msg.peer.id)
        ? state
        : { ...state, peers: [...state.peers, msg.peer] };
    case 'peer-left': {
      // If the leaver held the stage, free it locally too (the server also
      // broadcasts spotlight-state null, but clearing here avoids a stuck theater
      // if that message is missed). Same belt-and-suspenders for the moderator —
      // the server's moderator-state follow-up names the successor.
      const heldStage = state.spotlightHolderId === msg.peerId;
      return {
        ...state,
        peers: state.peers.filter((p) => p.id !== msg.peerId),
        spotlightHolderId: heldStage ? null : state.spotlightHolderId,
        spotlightKind: heldStage ? null : state.spotlightKind,
        moderatorId: state.moderatorId === msg.peerId ? null : state.moderatorId,
      };
    }
    case 'spotlight-state':
      return { ...state, spotlightHolderId: msg.holderId, spotlightKind: msg.kind };
    case 'moderator-state':
      return { ...state, moderatorId: msg.holderId };
    case 'room-lock-state': {
      const others = state.lockedRooms.filter((id) => id !== msg.room);
      return { ...state, lockedRooms: msg.locked ? [...others, msg.room] : others };
    }
    case 'soundboard-mute-state': {
      const others = state.mutedSoundboards.filter((id) => id !== msg.userId);
      return { ...state, mutedSoundboards: msg.muted ? [...others, msg.userId] : others };
    }
    case 'room-soundboard-state':
      return { ...state, roomSoundboardOff: !msg.enabled };
    case 'space-lock-state':
      return { ...state, spaceLocked: msg.locked };
    case 'ban-state':
      return { ...state, bannedUsers: msg.bannedUsers };
    case 'space-fallbacks-state':
      return { ...state, spaceFallbackUrls: msg.urls };
    case 'kicked':
      // Room-scope is handled by App (leaveRoom + notice); only a space-scope
      // kick/ban ends the session (room-full shape — terminal).
      return msg.scope === 'space'
        ? {
            ...INITIAL,
            status: 'kicked',
            error:
              msg.reason === 'banned'
                ? 'You were banned from this Space.'
                : 'You were removed from this Space.',
            rooms: state.rooms,
          }
        : state;
    case 'join-denied':
      return {
        ...INITIAL,
        status: 'kicked',
        error: joinDeniedMessage(msg.reason),
        rooms: state.rooms,
      };
    case 'room-full':
      return {
        ...INITIAL,
        status: 'room-full',
        error: `Room "${msg.room}" is full.`,
        rooms: state.rooms,
      };
    default:
      return state;
  }
}
