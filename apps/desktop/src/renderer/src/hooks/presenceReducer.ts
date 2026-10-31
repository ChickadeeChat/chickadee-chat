import {
  DELTA_MIRROR,
  PEER_MIRRORS,
  clampString,
  isFinalClose,
  isFreshJoinWelcome,
  isPeerMirror,
  isSpaceDelta,
  SERVER_CLOSE_CODES,
  type Peer,
  type ServerMessage,
} from '@chickadee/shared';
import { BOX_MIRRORS, knownPeers, see } from '../lib/peerBoxes';
import type { SignalingState } from './useSignaling';

/**
 * The pure presence reducer. Type-only import from useSignaling, so the cycle
 * erases at build time and the runtime edge runs one way: the hook imports this.
 *
 * Keep it pure, and keep identity where nothing changed: the presence store
 * notifies only when this returns a new state, and a peer tile skips another
 * peer's mirror only because its own `Peer` object survives it.
 */

/** The reset point: every terminal status and a fresh connect return to this. */
export const INITIAL: SignalingState = {
  status: 'idle',
  selfId: null,
  peers: [],
  error: null,
  spacePresence: [],
  spotlightHolderId: null,
  spotlightKind: null,
  moderatorId: null,
  mutedSoundboards: [],
  lockedRooms: [],
  endpoint: '',
  usingFallback: false,
  serverRolls: false,
  spaceMove: false,
  updateRequired: false,
};

export function joinDeniedMessage(
  reason: 'banned' | 'space-locked' | 'identity-conflict' | 'space-full' | 'space-moved',
): string {
  switch (reason) {
    case 'space-moved':
      return 'This Space moved. Ask the owner for the new code.';
    case 'banned':
      return 'You are banned from this Space.';
    case 'space-locked':
      return 'This Space is locked.';
    case 'space-full':
      return 'This Space is full. Try again once someone leaves.';
    case 'identity-conflict':
      // Our userId is bound to a token this device doesn't hold: one it lost, or
      // one presented by someone who claimed our userId while the server had no
      // record. Nothing in the app can clear that binding; a server restart does.
      return 'This server knows you by a different key. Ask whoever runs it to restart it.';
  }
}

/** What a socket closed with a final code tells the user, or null for a close to retry. */
export function closeRefusal(code: number, reason: string): Pick<SignalingState, 'error' | 'updateRequired'> | null {
  if (!isFinalClose(code)) return null;
  if (code === SERVER_CLOSE_CODES.outdated) return { error: 'This signaling server needs a newer version of Chickadee.', updateRequired: true };
  // A close reason is at most 123 bytes on the wire.
  const said = clampString(reason, 123);
  return { error: said ? `Signaling server: ${said}` : 'The signaling server refused the connection.', updateRequired: false };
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
  next[idx] = { ...entry, peer: see({ ...entry.peer, ...fields }, entry.peer) };
  return { ...state, spacePresence: next };
}

/** Fresh copies from the server, keeping what the members' boxes already opened to. */
function seeAll(state: SignalingState, peers: readonly Peer[]) {
  const known = knownPeers(state.peers, state.spacePresence);
  return peers.map((p) => see(p, known.get(p.userId)));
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
      peers: state.peers.map((p) => (p.id !== msg.from ? p : BOX_MIRRORS.has(msg.type) ? see({ ...p, ...patch }, p) : { ...p, ...patch })),
    };
  }
  if (isSpaceDelta(msg)) {
    // Cast for the same reason as the mirror arm above.
    const patch = (PEER_MIRRORS[DELTA_MIRROR[msg.type]].patch as (m: typeof msg) => Partial<Peer>)(msg);
    return patchSpacePeer(state, msg.userId, patch);
  }
  switch (msg.type) {
    case 'welcome':
      return {
        ...state,
        status: 'connected',
        error: null,
        selfId: msg.selfId,
        peers: seeAll(state, msg.peers),
        spotlightHolderId: msg.spotlightHolderId ?? null,
        spotlightKind: msg.spotlightKind ?? null,
        // Room-scoped like the spotlight: absent (lobby welcome) = no moderator.
        moderatorId: msg.moderatorId ?? null,
        // Room-scoped too, so a lobby welcome clears it rather than keeping
        // the state of the room just left.
        mutedSoundboards: msg.mutedSoundboards ?? [],
        // Space-scoped: omitted on a room-switch welcome, so omit-means-keep.
        lockedRooms: msg.lockedRooms ?? state.lockedRooms,
        // `??` would keep the old server's answer across a failover to an older one.
        serverRolls: isFreshJoinWelcome(msg) ? msg.serverRolls === true : state.serverRolls,
        spaceMove: isFreshJoinWelcome(msg) ? msg.spaceMove === true : state.spaceMove,
      };
    case 'space-presence': {
      const known = knownPeers(state.peers, state.spacePresence);
      return { ...state, spacePresence: msg.presence.map((p) => ({ ...p, peer: see(p.peer, known.get(p.peer.userId)) })) };
    }
    case 'space-peer-update': {
      const [peer] = seeAll(state, [msg.presence.peer]);
      const presence = { ...msg.presence, peer: peer! };
      const idx = state.spacePresence.findIndex((p) => p.peer.userId === peer!.userId);
      if (idx >= 0) {
        const next = [...state.spacePresence];
        next[idx] = presence;
        return { ...state, spacePresence: next };
      }
      return { ...state, spacePresence: [...state.spacePresence, presence] };
    }
    case 'space-peer-remove':
      return {
        ...state,
        spacePresence: state.spacePresence.filter((p) => p.peer.userId !== msg.userId),
      };
    case 'peer-joined':
      return state.peers.some((p) => p.id === msg.peer.id)
        ? state
        : { ...state, peers: [...state.peers, ...seeAll(state, [msg.peer])] };
    case 'peer-left': {
      // If the leaver held the stage, free it locally too (the server also
      // broadcasts spotlight-state null, but clearing here avoids a stuck theater
      // if that message is missed). Same belt-and-suspenders for the moderator:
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
    case 'kicked':
      // Room-scope is handled by useSpaceSync (leaveRoom + notice); only a
      // space-scope kick/ban ends the session, like join-denied.
      return msg.scope === 'space'
        ? {
            ...INITIAL,
            status: 'kicked',
            error:
              msg.reason === 'banned'
                ? 'You were banned from this Space.'
                : 'You were removed from this Space.',
          }
        : state;
    case 'join-denied':
      return {
        ...INITIAL,
        status: 'kicked',
        error: joinDeniedMessage(msg.reason),
      };
    default:
      return state;
  }
}
