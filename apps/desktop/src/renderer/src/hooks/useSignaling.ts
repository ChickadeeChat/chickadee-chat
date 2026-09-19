import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { INITIAL, applyPresenceUpdate } from './presenceReducer';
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
  // Terminal: kicked/banned from the Space, or a join was denied by a Space gate
  // (banned / space-locked / identity / space-full). A refused ROOM is not
  // terminal: it arrives as a room-scope `kicked` and the connection survives.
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
  /** Stable userIds a moderator has muted the soundboard for, in THIS room. Room-scoped and ephemeral. */
  mutedSoundboards: string[];
  /** Bare ids of this Space's rooms currently locked to new entrants. */
  lockedRooms: string[];
  spaceLocked: boolean;
  /** The Space's owner switched shared folders off. */
  sharedFoldersOff: boolean;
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
  joinSecret?: string;
  /**
   * Per-space secret proving this client owns `userId` (see the protocol's
   * `join`). Replayed on every reconnect, since the join payload is rebuilt
   * from refs on each socket open.
   */
  identityToken: string;
  /**
   * Ordered endpoints to walk (see shared/signalingEndpoints). The first is the
   * primary; the rest are tried on failure. An empty/absent list keeps the
   * previous endpoints, so a caller that only means to refresh other params
   * can't accidentally strand the connection.
   */
  signalingUrls?: string[];
  /** The persisted owner, which restores the server's record after a restart. */
  ownerId?: string | null;
  bannerDataUrl?: string | null;
  uiAccentColor?: string | null;
}

export interface Signaling extends SignalingState {
  join: (params: JoinParams) => void;
  leave: () => void;
  joinRoom: (room: string | null) => void;
  /**
   * Skip the current backoff/cooldown wait and retry immediately. No-op if
   * there's no session to reconnect (e.g. after `leave()` or `kicked`).
   * Doesn't reset the attempt counter — a manual retry should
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
  /** Everyone-mode sharing: sent when it changes, and carried by every join so a reconnect keeps it. */
  setSharedFolder: (shared: boolean) => void;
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
  // unlike every other ref here. useSoundboardManifest's broadcast fires on a
  // manifest CHANGE, which a reconnect isn't, so a reset would advertise an
  // empty library that nothing ever corrects.
  const soundboardClipsRef = useRef<SoundboardClipMeta[]>([]);
  // Not reset by join() either: the Space it describes is App's to re-derive.
  const sharedFolderRef = useRef(false);
  const voicePreferenceRef = useRef<string>('');
  const accentColorRef = useRef<string>('');
  const joinSecretRef = useRef<string>('');
  // Replayed on every socket open below, so an auto-reconnect re-proves this
  // client's claim to userId without any extra plumbing. '' = not yet minted.
  const identityTokenRef = useRef<string>('');
  // Followed from the wire rather than fixed at join like the banner: a
  // reconnect replaying a pre-transfer owner into a restarted server would hand
  // the Space back to whoever gave it away.
  const ownerIdRef = useRef<string | null>(null);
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
          // Use space-specific secret if provided, else fallback to global.
          secret: joinSecretRef.current || (window.chickadee?.joinSecret ?? ''),
          identityToken: identityTokenRef.current,
          ownerId: ownerIdRef.current,
          bannerDataUrl: bannerDataUrlRef.current,
          uiAccentColor: uiAccentColorRef.current,
          soundboardClips: soundboardClipsRef.current,
          sharedFolder: sharedFolderRef.current,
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
      if ((msg.type === 'welcome' || msg.type === 'owner-state') && msg.ownerId) ownerIdRef.current = msg.ownerId;

      // 4. Apply the presence state update.
      setState((prev) => applyPresenceUpdate(prev, msg));

      // 5. Side effects for terminal cases: a Space join denial and a
      // space-scope kick/ban end the session (no reconnect).
      if (msg.type === 'join-denied' || (msg.type === 'kicked' && msg.scope === 'space')) {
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
          prev.status === 'kicked' || prev.status === 'error'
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
      joinSecretRef.current = params.joinSecret ?? '';
      identityTokenRef.current = params.identityToken;
      if (params.signalingUrls?.length) {
        endpointsRef.current = params.signalingUrls;
        endpointIndexRef.current = 0;
      }
      ownerIdRef.current = params.ownerId ?? null;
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

  const setSharedFolder = useCallback(
    (shared: boolean) => {
      if (sharedFolderRef.current === shared) return;
      sharedFolderRef.current = shared;
      send({ type: 'shared-folder-state', shared });
    },
    [send],
  );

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
    setSharedFolder,
  };
}
