import { useCallback, useEffect, useRef, useState } from 'react';
import {
  endpointLabel,
  nextEndpointIndex,
  parseServerMessage,
  type BannedUser,
  type ClientMessage,
  type CustomStatus,
  type Peer,
  type PeerId,
  type PresenceStatus,
  type Room,
  type ServerMessage,
  type SoundboardClipMeta,
  type SpacePresence,
  type TilePatternId,
} from '@chickadee/shared';
import {
  COOLDOWN_RECONNECT_MS,
  ONLINE_PROBE_TIMEOUT_MS,
  PING_INTERVAL_MS,
  heartbeatExpired,
  reconnectDelayMs,
  reconnectExhausted,
} from '../lib/reconnectPolicy';
import { verifySpace, type SpaceVerifyResult } from '../lib/verifySpace';

/** A listener invoked for every inbound server message (used by the WebRTC layer). */
export type MessageListener = (message: ServerMessage) => void;

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'room-full'
  // Terminal, like room-full: kicked/banned from the Space, or a join was
  // denied by a moderation gate (banned / space-locked / room-locked).
  | 'kicked'
  | 'error'
  | 'closed';

export interface SignalingState {
  status: ConnectionStatus;
  selfId: PeerId | null;
  peers: Peer[];
  error: string | null;
  rooms: Room[];
  spacePresence: SpacePresence[];
  /** The peer id currently holding the room's single "stage" slot, or null if free. */
  spotlightHolderId: PeerId | null;
  spotlightKind: 'screen' | 'camera' | null;
  /** Session id of the current room's moderator (longest-present member), or null outside a room. */
  moderatorId: PeerId | null;
  /** Bare ids of this Space's rooms currently locked to new entrants. */
  lockedRooms: string[];
  spaceLocked: boolean;
  /** The Space's ban list (mirrored to every member; persisted for owner re-seeding). */
  bannedUsers: BannedUser[];
  /**
   * The Space's backup signaling servers, owner-managed and mirrored to every
   * member. Persisted locally by all of them, because this list can't be
   * delivered through the server it exists to replace — it has to be on disk
   * before the outage.
   */
  spaceFallbackUrls: string[];
  /**
   * The endpoint this connection is currently using, '' before the first
   * attempt. Surfaced rather than kept internal because failover is otherwise
   * invisible: a member who has failed over to a backup server while the rest
   * of the group is still on the primary sees a working-but-empty room, and
   * without this there is nothing to explain why.
   */
  endpoint: string;
  /** Whether `endpoint` is something other than the first choice, i.e. failover is active. */
  usingFallback: boolean;
}

/**
 * Everything `join()` needs. An options object rather than the positional list
 * it grew from — at a dozen-plus parameters, every optional one had to be
 * passed as `undefined` to reach the ones after it, and a mis-ordered argument
 * of the same type would type-check cleanly.
 */
export interface JoinParams {
  spaceId: string;
  room: string | null;
  displayName: string;
  userId: string;
  rooms: Room[];
  status: PresenceStatus;
  customStatus?: CustomStatus | null;
  avatarDataUrl?: string | null;
  voicePreference?: string;
  accentColor?: string;
  tilePattern?: TilePatternId;
  joinSecret?: string;
  /**
   * Per-space secret proving this client owns `userId` (see the protocol's
   * `join`). Replayed on every reconnect, since the join payload is rebuilt
   * from refs on each socket open.
   */
  identityToken?: string;
  /**
   * Ordered endpoints to walk (see shared/signalingEndpoints). The first is the
   * primary; the rest are tried on failure. An empty/absent list keeps the
   * previous endpoints, so a caller that only means to refresh other params
   * can't accidentally strand the connection.
   */
  signalingUrls?: string[];
  bannerDataUrl?: string | null;
  uiAccentColor?: string | null;
}

export interface Signaling extends SignalingState {
  join: (params: JoinParams) => void;
  leave: () => void;
  joinRoom: (room: string | null) => void;
  /**
   * Skip the current backoff/cooldown wait and retry immediately. No-op if
   * there's no session to reconnect (e.g. after `leave()`, `kicked`, or
   * `room-full`). Doesn't reset the attempt counter — a manual retry should
   * skip the wait, not re-arm the fast exponential burst.
   */
  reconnect: () => void;
  send: (message: ClientMessage) => void;
  /**
   * Non-mutating existence probe over a throwaway socket (independent of the
   * persistent connection) — see lib/verifySpace.ts.
   */
  verifySpace: (
    spaceId: string,
    signalingUrls: readonly string[],
    secret?: string,
  ) => Promise<SpaceVerifyResult>;
  /** Subscribe to raw inbound server messages; returns an unsubscribe fn. */
  subscribe: (listener: MessageListener) => () => void;
  /** Claim the room's stage for a screen/camera; `force` takes it over from the current holder. */
  claimSpotlight: (kind: 'screen' | 'camera', force?: boolean) => void;
  releaseSpotlight: () => void;
  /**
   * Keep the join-payload ref fresh so a future reconnect's `join` message
   * carries the current custom-clip library (mirrors how avatar/accent stay
   * current — no separate reannounce path needed since the manifest already
   * rides `join` directly, unlike media state).
   */
  setSoundboardClips: (clips: SoundboardClipMeta[]) => void;
}

const INITIAL: SignalingState = {
  status: 'idle',
  selfId: null,
  peers: [],
  error: null,
  rooms: [],
  spacePresence: [],
  spotlightHolderId: null,
  spotlightKind: null,
  moderatorId: null,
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
      return 'Another session is already using your identity in this Space. Close it and retry — or, if this persists, reset your identity in Settings.';
  }
}

/** Pure reducer: maps an inbound server message to a new SignalingState. Exported for unit tests. */
export function applyPresenceUpdate(state: SignalingState, msg: ServerMessage): SignalingState {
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
    case 'space-peer-status': {
      // Delta-only counterpart to space-peer-update (see protocol.ts): patch the
      // one field rather than replacing the SpacePresence, so a status flip
      // can't clobber a newer avatar/room the full-update path just delivered.
      // Unknown userId = no entry to patch, which is a no-op by construction.
      const idx = state.spacePresence.findIndex((p) => p.peer.userId === msg.userId);
      if (idx < 0) return state;
      const next = [...state.spacePresence];
      const entry = next[idx];
      next[idx] = {
        ...entry,
        peer: { ...entry.peer, status: msg.status, customStatus: msg.customStatus ?? null },
      };
      return { ...state, spacePresence: next };
    }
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
    case 'mic-state':
      return {
        ...state,
        peers: state.peers.map((p) => (p.id === msg.from ? { ...p, muted: msg.muted } : p)),
      };
    case 'speaking-state':
      return {
        ...state,
        peers: state.peers.map((p) => (p.id === msg.from ? { ...p, speaking: msg.speaking } : p)),
      };
    case 'cam-state':
      return {
        ...state,
        peers: state.peers.map((p) => (p.id === msg.from ? { ...p, cameraOn: msg.on } : p)),
      };
    case 'screen-state':
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from ? { ...p, screenStreamId: msg.streamId } : p,
        ),
      };
    case 'deafen-state':
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from ? { ...p, deafened: msg.deafened } : p,
        ),
      };
    case 'status-state':
      // The presence enum and the custom status line ride one message, so both
      // are applied together (see protocol.ts) — an absent customStatus means
      // "none", not "unchanged".
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from
            ? { ...p, status: msg.status, customStatus: msg.customStatus ?? null }
            : p,
        ),
      };
    case 'avatar-state':
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from ? { ...p, avatarDataUrl: msg.avatarDataUrl } : p,
        ),
      };
    case 'voice-state':
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from ? { ...p, voicePreference: msg.voicePreference } : p,
        ),
      };
    case 'accent-state':
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from ? { ...p, accentColor: msg.accentColor } : p,
        ),
      };
    case 'tile-pattern-state':
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from ? { ...p, tilePattern: msg.tilePattern } : p,
        ),
      };
    case 'soundboard-manifest-state':
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from ? { ...p, soundboardClips: msg.clips } : p,
        ),
      };
    case 'sink-state':
      return {
        ...state,
        peers: state.peers.map((p) =>
          p.id === msg.from
            ? { ...p, wantsVideo: msg.wantsVideo, videoSubscriptions: msg.subscriptions }
            : p,
        ),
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

/**
 * Manages the WebSocket connection to the signaling server and the room's
 * peer list. Auto-reconnects with backoff after an unexpected drop (re-joining
 * the same room), and runs an app-level ping/pong heartbeat to detect dead /
 * half-open connections. On reconnect the server assigns a new selfId, so the
 * WebRTC mesh rebuilds from the fresh `welcome`.
 */
export function useSignaling(): Signaling {
  const [state, setState] = useState<SignalingState>(INITIAL);
  const socketRef = useRef<WebSocket | null>(null);
  const listenersRef = useRef<Set<MessageListener>>(new Set());

  const spaceIdRef = useRef('');
  const roomRef = useRef<string | null>(null);
  const nameRef = useRef('');
  const userIdRef = useRef('');
  const roomsRef = useRef<Room[]>([]);
  const statusRef = useRef<PresenceStatus>('online');
  const customStatusRef = useRef<CustomStatus | null>(null);
  const avatarDataUrlRef = useRef<string | null>(null);
  const bannerDataUrlRef = useRef<string | null>(null);
  const uiAccentColorRef = useRef<string | null>(null);
  // Written ONLY by setSoundboardClips — deliberately not reset by join(),
  // unlike every other ref here. useSoundboardLibrary's broadcast fires on a
  // manifest CHANGE, which a reconnect isn't, so a reset would advertise an
  // empty library that nothing ever corrects.
  const soundboardClipsRef = useRef<SoundboardClipMeta[]>([]);
  const voicePreferenceRef = useRef<string>('');
  const accentColorRef = useRef<string>('');
  const tilePatternRef = useRef<TilePatternId>('none');
  const joinSecretRef = useRef<string>('');
  // Replayed on every socket open below, so an auto-reconnect re-proves this
  // client's claim to userId without any extra plumbing. '' = not yet minted.
  const identityTokenRef = useRef<string>('');
  /** Ordered endpoints to walk; index of the one the next connect() will use. */
  const endpointsRef = useRef<string[]>(['ws://localhost:8080']);
  const endpointIndexRef = useRef(0);
  const shouldReconnectRef = useRef(false);
  const attemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastPongRef = useRef(0);
  const connectRef = useRef<() => void>(() => {});

  const subscribe = useCallback((listener: MessageListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  }, []);

  const closeSocket = useCallback(() => {
    const socket = socketRef.current;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      socket.close();
      socketRef.current = null;
    }
  }, []);

  const scheduleReconnect = useCallback(() => {
    attemptsRef.current += 1;
    // Rotate on EVERY failed attempt rather than after the burst is exhausted:
    // that burst runs ~85s, and waiting it out before trying the second host
    // would defeat the point of configuring one. Wrapping means the burst keeps
    // cycling the list, so an endpoint that recovers mid-outage gets picked up.
    endpointIndexRef.current = nextEndpointIndex(endpointIndexRef.current, endpointsRef.current.length);
    if (reconnectExhausted(attemptsRef.current)) {
      // Fast burst exhausted — keep retrying forever at a slow cadence rather
      // than giving up permanently (shouldReconnectRef stays true, so every
      // later onclose re-enters this same branch for an indefinite loop).
      const trying = endpointsRef.current[endpointIndexRef.current] ?? '';
      setState((prev) => ({
        ...INITIAL,
        status: 'error',
        error:
          endpointsRef.current.length > 1
            ? `No signaling server reachable. Retrying ${endpointLabel(trying)}…`
            : 'Lost connection to the signaling server. Retrying…',
        rooms: prev.rooms,
        endpoint: trying,
        usingFallback: endpointIndexRef.current > 0,
      }));
      reconnectTimerRef.current = setTimeout(() => connectRef.current(), COOLDOWN_RECONNECT_MS);
      return;
    }
    setState((prev) => ({ ...prev, status: 'reconnecting' }));
    reconnectTimerRef.current = setTimeout(
      () => connectRef.current(),
      reconnectDelayMs(attemptsRef.current),
    );
  }, []);

  const connect = useCallback(() => {
    const url = endpointsRef.current[endpointIndexRef.current] ?? endpointsRef.current[0];
    if (!url) {
      setState((prev) => ({
        ...prev,
        status: 'error',
        error: 'No signaling server configured. Set one in Settings → Connection.',
      }));
      return;
    }
    const usingFallback = endpointIndexRef.current > 0;
    setState((prev) => ({ ...prev, endpoint: url, usingFallback }));

    const socket = new WebSocket(url);
    socketRef.current = socket;

    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: 'join',
          spaceId: spaceIdRef.current,
          room: roomRef.current,
          displayName: nameRef.current,
          userId: userIdRef.current,
          rooms: roomsRef.current,
          status: statusRef.current,
          customStatus: customStatusRef.current,
          avatarDataUrl: avatarDataUrlRef.current,
          voicePreference: voicePreferenceRef.current,
          accentColor: accentColorRef.current,
          tilePattern: tilePatternRef.current,
          // Use space-specific secret if provided, else fallback to global.
          secret: joinSecretRef.current || (window.chickadee?.joinSecret ?? ''),
          identityToken: identityTokenRef.current,
          bannerDataUrl: bannerDataUrlRef.current,
          uiAccentColor: uiAccentColorRef.current,
          soundboardClips: soundboardClipsRef.current,
        }),
      );
      // Heartbeat: ping periodically; if pongs stop, force-close → reconnect.
      lastPongRef.current = Date.now();
      pingTimerRef.current = setInterval(() => {
        if (heartbeatExpired(lastPongRef.current, Date.now())) {
          socket.close();
          return;
        }
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }));
        }
      }, PING_INTERVAL_MS);
    };

    socket.onmessage = (event) => {
      const msg = parseServerMessage(String(event.data));
      if (!msg) return;

      // 1. Pong: update heartbeat timestamp and return early.
      if (msg.type === 'pong') {
        lastPongRef.current = Date.now();
        return;
      }

      // 2. Fan out to the WebRTC layer before updating presence state.
      for (const listener of listenersRef.current) listener(msg);

      // 3. Side effect: reset attempt counter on successful (re)connect.
      if (msg.type === 'welcome') attemptsRef.current = 0;

      // 4. Apply the presence state update.
      setState((prev) => applyPresenceUpdate(prev, msg));

      // 5. Side effects for terminal cases: room-full, a moderation join
      // denial, and a space-scope kick/ban all end the session (no reconnect).
      if (
        msg.type === 'room-full' ||
        msg.type === 'join-denied' ||
        (msg.type === 'kicked' && msg.scope === 'space')
      ) {
        shouldReconnectRef.current = false;
        clearTimers();
        closeSocket();
      }
    };

    socket.onerror = () => {
      // The close handler decides whether to reconnect.
    };

    socket.onclose = () => {
      if (pingTimerRef.current) {
        clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (shouldReconnectRef.current) {
        scheduleReconnect();
      } else {
        setState((prev) =>
          prev.status === 'room-full' || prev.status === 'kicked' || prev.status === 'error'
            ? prev
            : { ...INITIAL, status: 'closed' },
        );
      }
    };
  }, [scheduleReconnect, clearTimers, closeSocket]);

  // Keep the ref pointing at the latest connect for scheduleReconnect to call.
  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const join = useCallback(
    (params: JoinParams) => {
      closeSocket();
      clearTimers();
      shouldReconnectRef.current = true;
      attemptsRef.current = 0;
      spaceIdRef.current = params.spaceId;
      roomRef.current = params.room;
      nameRef.current = params.displayName;
      userIdRef.current = params.userId;
      roomsRef.current = params.rooms;
      statusRef.current = params.status;
      customStatusRef.current = params.customStatus ?? null;
      avatarDataUrlRef.current = params.avatarDataUrl ?? null;
      voicePreferenceRef.current = params.voicePreference ?? '';
      accentColorRef.current = params.accentColor ?? '';
      tilePatternRef.current = params.tilePattern ?? 'none';
      joinSecretRef.current = params.joinSecret ?? '';
      identityTokenRef.current = params.identityToken ?? '';
      if (params.signalingUrls?.length) {
        endpointsRef.current = params.signalingUrls;
        endpointIndexRef.current = 0;
      }
      bannerDataUrlRef.current = params.bannerDataUrl ?? null;
      uiAccentColorRef.current = params.uiAccentColor ?? null;
      setState({ ...INITIAL, status: 'connecting', rooms: params.rooms });
      connect();
    },
    [closeSocket, clearTimers, connect],
  );

  const send = useCallback((message: ClientMessage) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }, []);

  const joinRoom = useCallback(
    (room: string | null) => {
      roomRef.current = room;
      send({ type: 'join-room', room });
    },
    [send],
  );

  const claimSpotlight = useCallback(
    (kind: 'screen' | 'camera', force?: boolean) => {
      send({ type: 'claim-spotlight', kind, force });
    },
    [send],
  );

  const releaseSpotlight = useCallback(() => {
    send({ type: 'release-spotlight' });
  }, [send]);

  const setSoundboardClips = useCallback((clips: SoundboardClipMeta[]) => {
    soundboardClipsRef.current = clips;
  }, []);

  const leave = useCallback(() => {
    shouldReconnectRef.current = false;
    clearTimers();
    closeSocket();
    setState(INITIAL);
  }, [clearTimers, closeSocket]);

  const reconnect = useCallback(() => {
    if (!shouldReconnectRef.current) return;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    setState((prev) => ({ ...prev, status: 'reconnecting' }));
    connect();
  }, [connect]);

  // Clean up timers + socket if the component unmounts mid-call.
  useEffect(() => {
    return () => {
      shouldReconnectRef.current = false;
      clearTimers();
      closeSocket();
    };
  }, [clearTimers, closeSocket]);

  // Proactively recover on an OS-reported network transition instead of only
  // passively waiting out the heartbeat. If we're mid-backoff/cooldown, skip
  // the wait. If a socket looks open, probe it first rather than blindly
  // tearing it down — some platforms fire spurious `online` events with no
  // real outage, and closing a healthy socket would just add a new disconnect
  // vector. The probe reuses the existing ping/pong heartbeat, just faster.
  useEffect(() => {
    const handleOnline = (): void => {
      if (!shouldReconnectRef.current) return;
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        if (reconnectTimerRef.current) {
          clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        connect();
        return;
      }
      const pongAtProbe = lastPongRef.current;
      socket.send(JSON.stringify({ type: 'ping' }));
      setTimeout(() => {
        if (socketRef.current === socket && lastPongRef.current === pongAtProbe) {
          socket.close();
        }
      }, ONLINE_PROBE_TIMEOUT_MS);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [connect]);

  return {
    ...state,
    join,
    leave,
    reconnect,
    joinRoom,
    send,
    subscribe,
    verifySpace,
    claimSpotlight,
    releaseSpotlight,
    setSoundboardClips,
  };
}
