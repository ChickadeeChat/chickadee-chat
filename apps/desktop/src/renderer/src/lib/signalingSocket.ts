import { parseServerMessage, type ClientMessage, type ServerMessage } from '@chickadee/shared';
import { ownerVerdictOf, stepsHold } from './ownerPin';
import { refusalOf, type Refusal } from './refusal';
import { CONNECT_TIMEOUT_MS, ONLINE_PROBE_TIMEOUT_MS, PING_INTERVAL_MS, heartbeatExpired } from './reconnectPolicy';
import { readSpace } from './spaceRecord';

export type SocketEnding = 'dropped' | 'unfollowed' | Refusal;

export interface SignalingSocket {
  /** Sends once the join has gone out: the server drops whatever precedes a join. */
  send(message: ClientMessage): void;
  /** The `online` check: an open socket is pinged, and ends as dropped if no pong comes back in time; a connecting one is left to finish. */
  probe(): void;
  /** Connecting or open, and not ended. */
  live(): boolean;
  /** Ends it silently: nothing it started calls back. Idempotent. */
  close(): void;
}

/** One signaling socket's life, from the server's challenge to its end: the connect deadline, the join it signs, the heartbeat and the owner pin's queue. Once it ends, by itself or by close(), nothing it started acts, because a replaced socket must never reach presence or the walk. */
export function openSignalingSocket(
  url: string,
  opts: {
    spaceId: string;
    prove: (nonce: string, host: string) => Promise<string>;
    /** The join and the Local Peer's replay, built when the proof lands, so they read the room and the Space fields then. The join holds only the mirrors the Local Peer has and the server defaults the rest, so it is no `ClientMessage`. */
    joinMessages: (proof: string) => object[];
    /** Each message the owner pin lets through, in order. */
    onMessage: (msg: ServerMessage) => void;
    /** At most once, after the socket has closed itself. */
    onEnd: (ending: SocketEnding) => void;
  },
): SignalingSocket {
  const socket = new WebSocket(url);
  let closed = false;
  let joined = false;
  let lastPong = 0;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const close = (): void => {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    if (heartbeat) clearInterval(heartbeat);
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    socket.close();
  };

  const end = (ending: SocketEnding): void => {
    if (closed) return;
    close();
    opts.onEnd(ending);
  };

  // A timeout ends the socket without waiting for onclose, which a silent server sends 60 s late (measured).
  const deadline = setTimeout(() => end('dropped'), CONNECT_TIMEOUT_MS);

  const send = (message: ClientMessage): void => {
    if (!closed && joined && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  let answered = false;
  const answer = (nonce: string): void => {
    if (answered) return;
    answered = true;
    void opts.prove(nonce, new URL(url).host.toLowerCase())
      .catch(() => '')
      .then((proof) => {
        if (closed || socket.readyState !== WebSocket.OPEN) return;
        clearTimeout(deadline);
        joined = true;
        for (const message of opts.joinMessages(proof)) socket.send(JSON.stringify(message));
        // Heartbeat: ping periodically; if pongs stop, end as dropped → reconnect.
        lastPong = Date.now();
        heartbeat = setInterval(() => {
          if (heartbeatExpired(lastPong, Date.now())) return end('dropped');
          send({ type: 'ping' });
        }, PING_INTERVAL_MS);
      });
  };

  // A message naming a new owner holds every later one until its hand-overs verify, so nothing applies under an owner
  // the record cannot follow (lib/ownerPin.ts).
  const queue: ServerMessage[] = [];
  let verifying = false;
  const pump = (): void => {
    while (!verifying && queue.length > 0 && !closed) {
      const msg = queue.shift()!;
      const verdict = ownerVerdictOf(opts.spaceId, msg, readSpace);
      if (verdict?.kind === 'mismatch') return end('unfollowed');
      if (verdict && verdict.steps.length > 0) {
        verifying = true;
        void stepsHold(verdict.steps).then((holds) => {
          if (closed) return;
          verifying = false;
          if (!holds) return end('unfollowed');
          opts.onMessage(msg);
          pump();
        });
        return;
      }
      opts.onMessage(msg);
    }
  };

  socket.onmessage = (event) => {
    const msg = parseServerMessage(String(event.data));
    if (!msg) return;

    // The challenge opens the session: the connect deadline runs until the join it signs goes out.
    if (msg.type === 'challenge') {
      answer(msg.nonce);
      return;
    }

    // Pong: update heartbeat timestamp and return early.
    if (msg.type === 'pong') {
      lastPong = Date.now();
      return;
    }

    queue.push(msg);
    pump();
  };

  socket.onerror = () => {
    // The close handler decides whether to reconnect.
  };

  socket.onclose = (event) => {
    // A final close skips failover too: the backup runs the same code, and moving there alone splits the Space.
    end(refusalOf({ type: 'close', code: event.code, reason: event.reason }) ?? 'dropped');
  };

  return {
    send,
    probe() {
      if (closed || socket.readyState !== WebSocket.OPEN) return;
      const pongAtProbe = lastPong;
      socket.send(JSON.stringify({ type: 'ping' }));
      setTimeout(() => {
        if (lastPong === pongAtProbe) end('dropped');
      }, ONLINE_PROBE_TIMEOUT_MS);
    },
    live: () => !closed && socket.readyState <= WebSocket.OPEN,
    close,
  };
}
