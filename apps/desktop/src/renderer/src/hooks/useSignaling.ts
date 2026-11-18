import { useCallback, useEffect, useRef, useState } from 'react';
import { INITIAL, applyPresenceUpdate } from './presenceReducer';
import { cantConnect, readPresence, writePresence } from '../lib/presence';
import { ownerVerdictOf, stepsHold } from '../lib/ownerPin';
import { applyRefusal, confirmDenial, refusalOf, type Refusal } from '../lib/refusal';
import {
  endpointHost,
  hostRanks,
  parseServerMessage,
  PROTOCOL_VERSION,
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
  CONNECT_TIMEOUT_MS,
  COOLDOWN_RECONNECT_MS,
  FAILOVER_HOLD_MS,
  FAIL_BACK_INTERVAL_MS,
  ONLINE_PROBE_TIMEOUT_MS,
  PING_INTERVAL_MS,
  heartbeatExpired,
  nextHostIndex,
  reconnectDelayMs,
  reconnectExhausted,
} from '../lib/reconnectPolicy';
import { firstFound, joinSecretFor, verifySpace } from '../lib/verifySpace';
import { createLocalPeer, type SetMirror } from '../lib/localPeer';
import { leaveRoom, readCurrentRoom, subscribeCurrentRoom } from '../lib/currentRoom';
import { lostConnectionText } from '../lib/localHost';
import { onSettingChange, readSetting } from '../lib/settings';
import { readSpace } from '../lib/spaceRecord';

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
  const socketRef = useRef<WebSocket | null>(null);
  const listenersRef = useRef<Set<MessageListener>>(new Set());

  const spaceIdRef = useRef('');
  const userIdRef = useRef('');
  const joinSecretRef = useRef<string>('');
  const proveRef = useRef<JoinParams['prove']>(async () => '');
  // The server drops anything before a join, and the join waits for the challenge, so nothing else goes out until it has.
  const joinedSocketRef = useRef<WebSocket | null>(null);
  const spaceFieldsRef = useRef<JoinParams['spaceFields']>(() => ({ rooms: [] }));
  /** Ordered endpoints to walk, grouped into ranked hosts (hostRanks); index of the host the next connect() uses. */
  const endpointsRef = useRef<JoinParams['signalingUrls']>(() => []);
  const ledgerHostsRef = useRef<NonNullable<JoinParams['ledgerHosts']>>(() => []);
  const hostIndexRef = useRef(0);
  // The address that last welcomed this session ('' after join), and when that socket dropped: the hold-down runs from the drop.
  const welcomedUrlRef = useRef('');
  const droppedAtRef = useRef<number | null>(null);
  // Bumped by clearTimers: an address race still running when it changes must never dial.
  const probeGenRef = useRef(0);
  // The welcomed address's host in the walk as it stands now, -1 before a welcome: a re-pin or a newer ledger can re-rank it.
  const welcomedRank = (hosts: readonly (readonly string[])[]): number =>
    hosts.findIndex((addresses) => addresses.some((address) => endpointHost(address) === endpointHost(welcomedUrlRef.current)));
  const shouldReconnectRef = useRef(false);
  const attemptsRef = useRef(0);
  // Armed by a welcome, spent by the next connect: the first retry after that socket drops dials the address that welcomed it.
  const stayOnceRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const failBackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const failBackProbingRef = useRef(false);
  // Set while a fail-back join is under way; a primary whose lock refuses it (its roster forgot us while we were on a
  // backup) sends us back there, and no fail-back is tried again this session, since every one would be refused the same way.
  const failingBackRef = useRef(false);
  const lockedAboveRef = useRef(false);
  const lastPongRef = useRef(0);
  const connectRef = useRef<() => void>(() => {});
  // The list the last connect walked, so a record edit while a retry waits can tell whether it brought new servers.
  const walkedRef = useRef<readonly string[]>([]);

  const send = useCallback((message: ClientMessage) => {
    const socket = socketRef.current;
    if (socket && socket === joinedSocketRef.current && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }, []);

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
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (failBackTimerRef.current) {
      clearInterval(failBackTimerRef.current);
      failBackTimerRef.current = null;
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
    // Rotate on every failed attempt rather than after the burst is exhausted:
    // that burst runs ~85s, and waiting it out before trying the second host
    // would defeat the point of configuring one. Wrapping means the burst keeps
    // cycling the list, so a host that recovers mid-outage gets picked up.
    // Two exceptions keep us with the host that welcomed us, since a blip of our own
    // (a Wi-Fi roam, a laptop waking) or its restart says nothing against it, and landing
    // on a backup alone would take us out of everyone else's call: the first retry dials
    // its address (stayOnceRef, spent by connect), and for FAILOVER_HOLD_MS no lower-ranked host is tried.
    const hosts = hostRanks(endpointsRef.current(), ledgerHostsRef.current());
    if (!stayOnceRef.current) {
      const welcomed = welcomedRank(hosts);
      const held = welcomed >= 0 && droppedAtRef.current !== null && Date.now() - droppedAtRef.current < FAILOVER_HOLD_MS;
      hostIndexRef.current = nextHostIndex(hostIndexRef.current, hosts.length, held ? welcomed : hosts.length - 1);
      if (hosts.length > 1) console.info(`[signaling] failover to host ${hostIndexRef.current}/${hosts.length}`);
    }
    if (reconnectExhausted(attemptsRef.current)) {
      // Fast burst exhausted: keep retrying forever at a slow cadence rather
      // than giving up permanently (shouldReconnectRef stays true, so every
      // later onclose re-enters this same branch for an indefinite loop).
      // The room and what presence last said stay, because a call goes on peer
      // to peer without us; the mesh leaves the room once no link is alive, so a
      // retry hours later never drops anyone back into a call they forgot.
      const trying = hosts[hostIndexRef.current]?.[0] ?? '';
      writePresence((prev) => ({
        ...prev,
        status: 'error',
        error: lostConnectionText(hosts.flat(), trying, window.chickadee?.signalingUrl ?? '', prev.ownerMismatch),
        endpoint: trying,
        usingFallback: hostIndexRef.current > 0,
      }));
      reconnectTimerRef.current = setTimeout(() => connectRef.current(), COOLDOWN_RECONNECT_MS);
      return;
    }
    writePresence((prev) => ({ ...prev, status: 'reconnecting' }));
    reconnectTimerRef.current = setTimeout(
      () => connectRef.current(),
      reconnectDelayMs(attemptsRef.current),
    );
  }, []);

  /** A socket lost for no refusal. A timeout calls it with the socket detached, not waiting for onclose, which a silent server sends 60 s late (measured). */
  const dropped = useCallback(() => {
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (failBackTimerRef.current) {
      clearInterval(failBackTimerRef.current);
      failBackTimerRef.current = null;
    }
    if (stayOnceRef.current && droppedAtRef.current === null) droppedAtRef.current = Date.now();
    if (shouldReconnectRef.current) scheduleReconnect();
    else writePresence((prev) => (cantConnect(prev) ? prev : { ...INITIAL, status: 'closed' }));
  }, [scheduleReconnect]);

  // A client left on a backup while newcomers land on the recovered primary splits the Space,
  // so it returns to a higher-ranked host once that host says the Space exists there. A call moves only when the server relays
  // `rehome` and every member lists the cap (the mover announces it first, so the room follows); any other call finishes where it is.
  // A room nobody else is in has no call to keep.
  const tryFailBack = useCallback(
    async (socket: WebSocket) => {
      if (failBackProbingRef.current || lockedAboveRef.current) return;
      const inCall = (): boolean => readCurrentRoom() !== null && readPresence().peers.length > 0;
      const canMoveCall = (): boolean => readPresence().rehome && readPresence().peers.every((p) => p.caps.includes(REHOME_CAP));
      if (inCall() && !canMoveCall()) return;
      failBackProbingRef.current = true;
      try {
        const hosts = hostRanks(endpointsRef.current(), ledgerHostsRef.current());
        const above = hosts.slice(0, Math.max(welcomedRank(hosts), 0));
        const answers = await Promise.all(above.map((urls) => verifySpace(spaceIdRef.current, urls, joinSecretRef.current)));
        const better = answers.findIndex((answer) => answer.result === 'exists');
        if (better < 0 || socketRef.current !== socket || (inCall() && !canMoveCall())) return;
        const withCall = inCall();
        if (withCall) send({ type: 'rehome' });
        closeSocket();
        clearTimers();
        attemptsRef.current = 0;
        stayOnceRef.current = false;
        hostIndexRef.current = better;
        console.info(`[signaling] fail-back to host ${better}`);
        failingBackRef.current = true;
        // Peers kept and status reconnecting: the mesh carries the call's links across only after a non-connected status.
        writePresence(withCall ? (prev) => ({ ...prev, status: 'reconnecting' }) : { ...INITIAL, status: 'connecting' });
        connectRef.current();
      } finally {
        failBackProbingRef.current = false;
      }
    },
    [closeSocket, clearTimers, send],
  );

  const startFailBack = useCallback(
    (socket: WebSocket) => {
      if (failBackTimerRef.current) clearInterval(failBackTimerRef.current);
      failBackTimerRef.current = null;
      if (welcomedRank(hostRanks(endpointsRef.current(), ledgerHostsRef.current())) <= 0) return;
      failBackTimerRef.current = setInterval(() => void tryFailBack(socket), FAIL_BACK_INTERVAL_MS);
    },
    [tryFailBack],
  );

  const connect = useCallback(() => {
    // Whatever this replaces (a retry still connecting, a socket still closing) must never act again.
    closeSocket();
    clearTimers();
    const hosts = hostRanks(endpointsRef.current(), ledgerHostsRef.current());
    walkedRef.current = hosts.flat();
    // The list can shrink between attempts.
    if (hostIndexRef.current >= hosts.length) hostIndexRef.current = 0;
    const addresses = hosts[hostIndexRef.current];
    if (!addresses) {
      writePresence((prev) => ({
        ...prev,
        status: 'error',
        error: 'No signaling server configured. Set one in Settings → Connection.',
      }));
      return;
    }
    const usingFallback = hostIndexRef.current > 0;
    const stayUrl = stayOnceRef.current && addresses.includes(welcomedUrlRef.current) ? welcomedUrlRef.current : '';
    stayOnceRef.current = false;

    const dial = (url: string): void => {
      writePresence((prev) => ({ ...prev, endpoint: url, usingFallback }));

      const socket = new WebSocket(url);
      socketRef.current = socket;
      const giveUp = (): void => {
        if (socketRef.current !== socket) return;
        closeSocket();
        dropped();
      };
      const deadline = setTimeout(giveUp, CONNECT_TIMEOUT_MS);

      let answered = false;
      const answer = (nonce: string): void => {
        if (answered) return;
        answered = true;
        void proveRef.current(nonce, new URL(url).host.toLowerCase())
          .catch(() => '')
          .then((proof) => {
            if (socketRef.current !== socket || socket.readyState !== WebSocket.OPEN) return;
            clearTimeout(deadline);
            joinedSocketRef.current = socket;
            const { joinFields, replay } = localPeer.open();
            socket.send(
              JSON.stringify({
                type: 'join',
                spaceId: spaceIdRef.current,
                room: readCurrentRoom(),
                userId: userIdRef.current,
                secret: joinSecretFor(url, joinSecretRef.current),
                proof,
                protocol: PROTOCOL_VERSION,
                caps: [REHOME_CAP],
                ...spaceFieldsRef.current(),
                ...joinFields,
              }),
            );
            for (const message of replay) socket.send(JSON.stringify(message));
            // Heartbeat: ping periodically; if pongs stop, force-close → reconnect.
            lastPongRef.current = Date.now();
            pingTimerRef.current = setInterval(() => {
              if (heartbeatExpired(lastPongRef.current, Date.now())) {
                giveUp();
                return;
              }
              if (socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: 'ping' }));
              }
            }, PING_INTERVAL_MS);
          });
      };

      /** A server naming an owner the record cannot follow: nothing more from it applies, and the walk moves on. */
      const ownerUnfollowed = (): void => {
        closeSocket();
        writePresence((prev) => ({ ...prev, ownerMismatch: true }));
        dropped();
      };

      const apply = (msg: ServerMessage): void => {
        // 2. Fan out to the WebRTC layer before updating presence state.
        for (const listener of listenersRef.current) listener(msg);

        // 3. Side effect: reset attempt counter on successful (re)connect.
        if (msg.type === 'welcome') {
          attemptsRef.current = 0;
          welcomedUrlRef.current = url;
          droppedAtRef.current = null;
          failingBackRef.current = false;
          stayOnceRef.current = true;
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
          if (msg.reason === 'space-locked' && failingBackRef.current) {
            failingBackRef.current = false;
            lockedAboveRef.current = true;
            console.info('[signaling] fail-back refused by the lock, back to the backup');
            hostIndexRef.current = Math.max(welcomedRank(hostRanks(endpointsRef.current(), ledgerHostsRef.current())), 0);
            stayOnceRef.current = true;
            return dropped();
          }
          const spaceId = spaceIdRef.current;
          void confirmDenial(spaceId, msg).then((refusal) => {
            // A join, a leave or a retry since owns the session now.
            if (spaceIdRef.current !== spaceId || socketRef.current || !shouldReconnectRef.current) return;
            if (refusal) refuse(refusal);
            else ownerUnfollowed();
          });
        }
      };

      // A message naming a new owner holds every later one until its hand-overs verify, so nothing applies under an owner
      // the record cannot follow (lib/ownerPin.ts).
      const queue: ServerMessage[] = [];
      let verifying = false;
      const pump = (): void => {
        while (!verifying && queue.length > 0 && socketRef.current === socket) {
          const msg = queue.shift()!;
          const verdict = ownerVerdictOf(spaceIdRef.current, msg, readSpace);
          if (verdict?.kind === 'mismatch') return ownerUnfollowed();
          if (verdict && verdict.steps.length > 0) {
            verifying = true;
            void stepsHold(verdict.steps).then((holds) => {
              if (socketRef.current !== socket) return;
              verifying = false;
              if (!holds) return ownerUnfollowed();
              apply(msg);
              pump();
            });
            return;
          }
          apply(msg);
        }
      };

      socket.onmessage = (event) => {
        const msg = parseServerMessage(String(event.data));
        if (!msg) return;

        // 0. The challenge opens the session: the connect deadline runs until the join it signs goes out.
        if (msg.type === 'challenge') {
          answer(msg.nonce);
          return;
        }

        // 1. Pong: update heartbeat timestamp and return early.
        if (msg.type === 'pong') {
          lastPongRef.current = Date.now();
          return;
        }

        queue.push(msg);
        pump();
      };

      socket.onerror = () => {
        // The close handler decides whether to reconnect.
      };

      socket.onclose = (event) => {
        clearTimeout(deadline);
        // Detached, like a socket closed from here: a hand-over still being checked must not apply once it has dropped.
        if (socketRef.current === socket) socketRef.current = null;
        // A final close skips failover too: the backup runs the same code, and moving there alone splits the Space.
        const refusal = refusalOf({ type: 'close', code: event.code, reason: event.reason });
        if (refusal) refuse(refusal);
        else dropped();
      };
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
  }, [closeSocket, clearTimers, dropped, refuse, scheduleReconnect, localPeer, startFailBack, tryFailBack]);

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
      endpointsRef.current = params.signalingUrls;
      ledgerHostsRef.current = params.ledgerHosts ?? (() => []);
      hostIndexRef.current = 0;
      welcomedUrlRef.current = '';
      droppedAtRef.current = null;
      stayOnceRef.current = false;
      failingBackRef.current = false;
      lockedAboveRef.current = false;
      writePresence({ ...INITIAL, status: 'connecting' });
      connect();
    },
    [closeSocket, clearTimers, connect],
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
        if (socket && socket.readyState <= WebSocket.OPEN) return;
        const space = readSpace(spaceIdRef.current);
        if (!space || readSetting('activeSpaceId') !== space.id) return;
        const urls = hostRanks(endpointsRef.current(), ledgerHostsRef.current()).flat();
        // A changed pinned server rejoins through useSpaces, and a retry here would only open a socket that join closes.
        if (walkedRef.current[0] !== undefined && urls[0] !== walkedRef.current[0]) return;
        const unpinned = !space.ownerId && readPresence().ownerMismatch;
        if (unpinned || urls.join(' ') !== walkedRef.current.join(' ')) reconnect();
      }),
    [reconnect],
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
  useEffect(() => {
    const handleOnline = (): void => {
      if (!shouldReconnectRef.current) return;
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        connect();
        return;
      }
      const pongAtProbe = lastPongRef.current;
      socket.send(JSON.stringify({ type: 'ping' }));
      setTimeout(() => {
        if (socketRef.current === socket && lastPongRef.current === pongAtProbe) {
          closeSocket();
          dropped();
        }
      }, ONLINE_PROBE_TIMEOUT_MS);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [connect, closeSocket, dropped]);

  return {
    join,
    leave,
    reconnect,
    send,
    subscribe,
    setMirror: localPeer.set,
  };
}
