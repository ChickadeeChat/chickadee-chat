import { useCallback, useEffect, useRef, useState } from 'react';
import { INITIAL, applyPresenceUpdate } from './presenceReducer';
import { cantConnect, readPresence, writePresence } from '../lib/presence';
import { applyRefusal, confirmDenial, refusalOf, type Refusal } from '../lib/refusal';
import {
  PROTOCOL_VERSION,
  CARRY_CAP,
  REHOME_CAP,
  type ClientMessage,
  type LedgerHost,
  type NonMirrorMessage,
  type PeerId,
  type ServerMessage,
  type SpaceJoinFields,
} from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from '../lib/peerBoxes';
import {
  COOLDOWN_RECONNECT_MS,
  FAIL_BACK_INTERVAL_MS,
  reconnectDelayMs,
  reconnectExhausted,
} from '../lib/reconnectPolicy';
import { openSignalingSocket, type SignalingSocket } from '../lib/signalingSocket';
import { createHostWalk } from '../lib/hostWalk';
import { firstFound, verifySpace } from '../lib/verifySpace';
import { createLocalPeer, type SetMirror } from '../lib/localPeer';
import { leaveRoom, readCurrentRoom, subscribeCurrentRoom } from '../lib/currentRoom';
import { UNHOMED, lostConnectionText } from '../lib/localHost';
import { onSettingChange, readSetting } from '../lib/settings';
import { ownsSpace, readSpace } from '../lib/spaceRecord';
import { whereItLives } from '../lib/spaces';

const unhomed = (spaceId: string): boolean => {
  const space = readSpace(spaceId);
  return ownsSpace(space) && whereItLives(space!) === 'none';
};

/** A listener invoked for every inbound server message (used by the WebRTC layer). */
export type MessageListener = (message: ServerMessage) => void;

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  // Terminal: kicked/banned from the Space, a join denied by a Space gate
  // (banned / space-locked / identity / space-full), or a final close (4000-4999).
  // A refused ROOM is not terminal: it arrives as a room-scope `kicked` and the
  // connection survives.
  | 'kicked'
  | 'error'
  | 'closed';

export interface SignalingState {
  status: ConnectionStatus;
  selfId: PeerId | null;
  peers: SeenPeer[];
  error: string | null;
  spacePresence: SeenSpacePresence[];
  /** The peer id currently holding the room's single "stage" slot, or null if free. */
  spotlightHolderId: PeerId | null;
  spotlightKind: 'screen' | 'camera' | null;
  /** Session id of the current room's moderator (longest-present member), or null outside a room. */
  moderatorId: PeerId | null;
  /** Stable userIds a moderator has muted the soundboard for, in THIS room. Room-scoped and ephemeral. */
  mutedSoundboards: string[];
  /** Bare ids of this Space's rooms currently locked to new entrants. */
  lockedRooms: string[];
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
  /** The server relays sealed rolls, so `/roll` goes to it; read off a fresh-join welcome. */
  sealedRolls: boolean;
  /** The server relays a Space move and closes the old Space, so the owner may move; read like `sealedRolls`. */
  spaceMove: boolean;
  /** The server relays `rehome`, so a call may move between hosts together; read like `sealedRolls`. */
  rehome: boolean;
  /** Where the server publishes its source ('' = it sent none); read like `sealedRolls`. */
  sourceUrl: string;
  /** The server closed us as outdated, so the refusal offers an update. */
  updateRequired: boolean;
  /** The last server that answered named an owner this Space's record cannot follow; a welcome that passes clears it. */
  ownerMismatch: boolean;
}

/**
 * Everything `join()` needs. An options object rather than the positional list
 * it grew from: at a dozen-plus parameters, every optional one had to be
 * passed as `undefined` to reach the ones after it, and a mis-ordered argument
 * of the same type would type-check cleanly.
 */
export interface JoinParams {
  spaceId: string;
  userId: string;
  joinSecret?: string;
  /** Signs a socket's `challenge` as `userId` for the host it dialed (`joinProofMessage`), once per socket. */
  prove: (nonce: string, host: string) => Promise<string>;
  /**
   * Ordered endpoints to walk (see shared/signalingEndpoints). The first is the
   * primary; the rest are tried on failure. Read at each connect, rotation and
   * fail-back probe, never at join(), so the owner's backup edit reaches the
   * walk without a reconnect, which would rebuild every member's mesh.
   */
  signalingUrls: () => readonly string[];
  /** The Space ledger's hosts, which rank the walk's hosts; read wherever `signalingUrls` is. */
  ledgerHosts?: () => readonly LedgerHost[];
  /**
   * The Space record's rooms, owner, banner and UI accent, read as each socket
   * opens rather than at join(): a restarted server seeds itself from the
   * first join after it, and the record has followed the wire since, so a
   * reconnect never replays an owner who has handed the Space on, a banner
   * since changed, or a room list since edited.
   */
  spaceFields: () => SpaceJoinFields;
}

export interface Signaling {
  join: (params: JoinParams) => void;
  leave: () => void;
  /**
   * Skip the current backoff/cooldown wait and retry immediately. No-op if
   * there's no session to reconnect (e.g. after `leave()` or `kicked`).
   * Doesn't reset the attempt counter: a manual retry should
   * skip the wait, not re-arm the fast exponential burst.
   */
  reconnect: () => void;
  /** Everything but this client's own mirrors, which only `setMirror` sends. */
  send: (message: NonMirrorMessage) => void;
  /** Subscribe to raw inbound server messages; returns an unsubscribe fn. */
  subscribe: (listener: MessageListener) => () => void;
  /** Sets one of this client's own mirrors on its Local Peer (lib/localPeer.ts), which carries it to every socket. */
  setMirror: SetMirror;
}


/**
 * Manages the WebSocket connection to the signaling server and writes what it
 * says about everyone to the presence store (lib/presence.ts). Auto-reconnects
 * with backoff after an unexpected drop (re-joining the current room), and runs
 * an app-level ping/pong heartbeat to detect dead / half-open connections. On
 * reconnect the server assigns a new selfId, so the WebRTC mesh rebuilds from
 * the fresh `welcome`. Wherever it ends a session it leaves the current room,
 * so a later join lands in the Space with no room.
 */
export function useSignaling(): Signaling {
  const socketRef = useRef<SignalingSocket | null>(null);
  const listenersRef = useRef<Set<MessageListener>>(new Set());

  const spaceIdRef = useRef('');
  const userIdRef = useRef('');
  const joinSecretRef = useRef<string>('');
  const proveRef = useRef<JoinParams['prove']>(async () => '');
  const spaceFieldsRef = useRef<JoinParams['spaceFields']>(() => ({ rooms: [] }));
  const [walk] = useState(createHostWalk);
  // Bumped by clearTimers: an address race still running when it changes must never dial.
  const probeGenRef = useRef(0);
  const shouldReconnectRef = useRef(false);
  const attemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failBackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const failBackProbingRef = useRef(false);
  const connectRef = useRef<() => void>(() => {});

  const send = useCallback((message: ClientMessage) => socketRef.current?.send(message), []);

  const [localPeer] = useState(() => createLocalPeer(send));

  const subscribe = useCallback((listener: MessageListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const clearTimers = useCallback(() => {
    probeGenRef.current += 1;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (failBackTimerRef.current) {
      clearInterval(failBackTimerRef.current);
      failBackTimerRef.current = null;
    }
  }, []);

  const closeSocket = useCallback(() => {
    socketRef.current?.close();
    socketRef.current = null;
  }, []);

  const end = useCallback(() => {
    shouldReconnectRef.current = false;
    clearTimers();
    closeSocket();
    leaveRoom();
  }, [clearTimers, closeSocket]);

  const refuse = useCallback(
    (refusal: Refusal) => {
      end();
      writePresence({ ...INITIAL, status: 'kicked', error: refusal.words(null), updateRequired: refusal.updateRequired });
      applyRefusal(spaceIdRef.current, refusal);
    },
    [end],
  );

  const scheduleReconnect = useCallback(() => {
    attemptsRef.current += 1;
    const { trying, usingFallback, rotated } = walk.retry(Date.now());
    if (rotated) console.info(`[signaling] failover to host ${rotated.host}/${rotated.of}`);
    if (reconnectExhausted(attemptsRef.current)) {
      // Fast burst exhausted: keep retrying forever at a slow cadence rather
      // than giving up permanently (shouldReconnectRef stays true, so every
      // later onclose re-enters this same branch for an indefinite loop).
      // The room and what presence last said stay, because a call goes on peer
      // to peer without us; the mesh leaves the room once no link is alive, so a
      // retry hours later never drops anyone back into a call they forgot.
      writePresence((prev) => ({
        ...prev,
        status: 'error',
        error: lostConnectionText(trying, prev.ownerMismatch, unhomed(spaceIdRef.current)),
        endpoint: trying,
        usingFallback,
      }));
      reconnectTimerRef.current = setTimeout(() => connectRef.current(), COOLDOWN_RECONNECT_MS);
      return;
    }
    writePresence((prev) => ({ ...prev, status: 'reconnecting' }));
    reconnectTimerRef.current = setTimeout(
      () => connectRef.current(),
      reconnectDelayMs(attemptsRef.current),
    );
  }, [walk]);

  /** A socket lost for no refusal. */
  const dropped = useCallback(() => {
    if (failBackTimerRef.current) {
      clearInterval(failBackTimerRef.current);
      failBackTimerRef.current = null;
    }
    walk.dropped(Date.now());
    if (shouldReconnectRef.current) scheduleReconnect();
    else writePresence((prev) => (cantConnect(prev) ? prev : { ...INITIAL, status: 'closed' }));
  }, [scheduleReconnect, walk]);

  // A client left on a backup while newcomers land on the recovered primary splits the Space,
  // so it returns to a higher-ranked host once that host says the Space exists there. A call moves only when the server relays
  // `rehome` and every member lists the cap (the mover announces it first, so the room follows); any other call finishes where it is.
  // A room nobody else is in has no call to keep.
  const tryFailBack = useCallback(
    async (socket: SignalingSocket) => {
      const above = walk.above();
      if (failBackProbingRef.current || above.length === 0) return;
      const inCall = (): boolean => readCurrentRoom() !== null && readPresence().peers.length > 0;
      const canMoveCall = (): boolean => readPresence().rehome && readPresence().peers.every((p) => p.caps.includes(REHOME_CAP));
      if (inCall() && !canMoveCall()) return;
      failBackProbingRef.current = true;
      try {
        const answers = await Promise.all(above.map((urls) => verifySpace(spaceIdRef.current, urls, joinSecretRef.current)));
        const better = answers.findIndex((answer) => answer.result === 'exists');
        if (better < 0 || socketRef.current !== socket || (inCall() && !canMoveCall())) return;
        const withCall = inCall();
        if (withCall) send({ type: 'rehome' });
        closeSocket();
        clearTimers();
        attemptsRef.current = 0;
        walk.failBack(better);
        console.info(`[signaling] fail-back to host ${better}`);
        // Peers kept and status reconnecting: the mesh carries the call's links across only after a non-connected status.
        writePresence(withCall ? (prev) => ({ ...prev, status: 'reconnecting' }) : { ...INITIAL, status: 'connecting' });
        connectRef.current();
      } finally {
        failBackProbingRef.current = false;
      }
    },
    [closeSocket, clearTimers, send, walk],
  );

  const startFailBack = useCallback(
    (socket: SignalingSocket) => {
      if (failBackTimerRef.current) clearInterval(failBackTimerRef.current);
      failBackTimerRef.current = null;
      if (walk.above().length === 0) return;
      failBackTimerRef.current = setInterval(() => void tryFailBack(socket), FAIL_BACK_INTERVAL_MS);
    },
    [tryFailBack, walk],
  );

  /** A server naming an owner the record cannot follow: nothing more from it applies, and the walk moves on. */
  const unfollowed = useCallback(() => {
    writePresence((prev) => ({ ...prev, ownerMismatch: true }));
    dropped();
  }, [dropped]);

  const connect = useCallback(() => {
    // Whatever this replaces (a retry still connecting, a socket still closing) must never act again.
    closeSocket();
    clearTimers();
    const next = walk.next();
    if (!next) {
      writePresence((prev) => ({
        ...prev,
        status: 'error',
        error: unhomed(spaceIdRef.current) ? UNHOMED : 'This Space names no server · paste a fresh code',
      }));
      return;
    }
    const { addresses, stayUrl, usingFallback } = next;

    const dial = (url: string): void => {
      writePresence((prev) => ({ ...prev, endpoint: url, usingFallback }));

      const apply = (msg: ServerMessage): void => {
        // 2. Fan out to the WebRTC layer before updating presence state.
        for (const listener of listenersRef.current) listener(msg);

        // 3. Side effect: reset attempt counter on successful (re)connect.
        if (msg.type === 'welcome') {
          attemptsRef.current = 0;
          walk.welcomed(url);
          startFailBack(socket);
        }

        // 4. Apply the presence state update.
        writePresence((prev) => applyPresenceUpdate(prev, msg));

        // A room member is moving the call: follow at once rather than on our own timer.
        if (msg.type === 'rehome') void tryFailBack(socket);

        // 5. A space-scope kick/ban ends the session (no reconnect), and so does a Space join denial once its owner's word
        // checks out. That waits on a signature check, so the socket is detached first and nothing more from it acts meanwhile.
        if (msg.type === 'kicked' && msg.scope === 'space') refuse(refusalOf(msg)!);
        else if (msg.type === 'join-denied') {
          closeSocket();
          if (msg.reason === 'space-locked' && walk.lockRefused()) {
            console.info('[signaling] fail-back refused by the lock, back to the backup');
            return dropped();
          }
          const spaceId = spaceIdRef.current;
          void confirmDenial(spaceId, msg).then((refusal) => {
            // A join, a leave or a retry since owns the session now.
            if (spaceIdRef.current !== spaceId || socketRef.current || !shouldReconnectRef.current) return;
            if (refusal) refuse(refusal);
            else unfollowed();
          });
        }
      };

      const socket: SignalingSocket = openSignalingSocket(url, {
        spaceId: spaceIdRef.current,
        prove: proveRef.current,
        joinMessages: (proof) => {
          const { joinFields, replay } = localPeer.open();
          return [
            {
              type: 'join',
              spaceId: spaceIdRef.current,
              room: readCurrentRoom(),
              userId: userIdRef.current,
              secret: joinSecretRef.current,
              proof,
              protocol: PROTOCOL_VERSION,
              caps: [REHOME_CAP, CARRY_CAP],
              ...spaceFieldsRef.current(),
              ...joinFields,
            },
            ...replay,
          ];
        },
        onMessage: apply,
        onEnd: (ending) => {
          socketRef.current = null;
          if (ending === 'dropped') dropped();
          else if (ending === 'unfollowed') unfollowed();
          else refuse(ending);
        },
      });
      socketRef.current = socket;
    };

    if (stayUrl) return dial(stayUrl);
    if (addresses.length === 1) return dial(addresses[0]);
    // A host's addresses are raced, so a dead one costs nothing.
    writePresence((prev) => ({ ...prev, endpoint: addresses[0], usingFallback }));
    const generation = probeGenRef.current;
    void firstFound(spaceIdRef.current, addresses, joinSecretRef.current).then((found) => {
      if (probeGenRef.current !== generation) return;
      if (found) dial(found);
      else scheduleReconnect();
    });
  }, [closeSocket, clearTimers, dropped, unfollowed, refuse, scheduleReconnect, localPeer, startFailBack, tryFailBack, walk]);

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
      userIdRef.current = params.userId;
      joinSecretRef.current = params.joinSecret ?? '';
      proveRef.current = params.prove;
      spaceFieldsRef.current = params.spaceFields;
      walk.start(params.signalingUrls, params.ledgerHosts ?? (() => []));
      writePresence({ ...INITIAL, status: 'connecting' });
      connect();
    },
    [closeSocket, clearTimers, connect, walk],
  );

  // A room change travels over the open socket; `send` drops it on any other, whose join reads the room.
  useEffect(() => subscribeCurrentRoom(() => send({ type: 'join-room', room: readCurrentRoom() })), [send]);

  // Closed in the write itself: what is sealed for the next Space must never reach the old Space's socket.
  useEffect(
    () =>
      onSettingChange('activeSpaceId', () => {
        if (readSetting('activeSpaceId') !== spaceIdRef.current) closeSocket();
      }),
    [closeSocket],
  );

  const leave = useCallback(() => {
    end();
    writePresence(INITIAL);
  }, [end]);

  const reconnect = useCallback(() => {
    if (!shouldReconnectRef.current) return;
    writePresence((prev) => ({ ...prev, status: 'reconnecting' }));
    connect();
  }, [connect]);

  // A pasted code that clears the owner pin a mismatch stopped on, or brings new servers (lib/spaces.ts), is worth a
  // try now while a retry waits, not at the slowed pace.
  useEffect(
    () =>
      onSettingChange('spaces', () => {
        const socket = socketRef.current;
        if (socket?.live()) return;
        const space = readSpace(spaceIdRef.current);
        if (!space || readSetting('activeSpaceId') !== space.id) return;
        const change = walk.changed();
        // A changed pinned server rejoins through useSpaces, and a retry here would only open a socket that join closes.
        if (change === 'pin') return;
        const unpinned = !space.ownerId && readPresence().ownerMismatch;
        if (unpinned || change === 'list') reconnect();
      }),
    [reconnect, walk],
  );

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
  // tearing it down: some platforms fire spurious `online` events with no
  // real outage, and closing a healthy socket would just add a new disconnect
  // vector. The probe reuses the existing ping/pong heartbeat, just faster.
  // A connect in flight is left to finish rather than restarted: a socket still opening, or a race of the host's
  // addresses, which holds neither a socket nor a retry timer.
  useEffect(() => {
    const handleOnline = (): void => {
      if (!shouldReconnectRef.current) return;
      const socket = socketRef.current;
      if (socket?.live()) return socket.probe();
      if (socket || reconnectTimerRef.current) connect();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [connect]);

  return {
    join,
    leave,
    reconnect,
    send,
    subscribe,
    setMirror: localPeer.set,
  };
}
