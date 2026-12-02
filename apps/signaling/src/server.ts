import { randomBytes } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import type { Socket } from 'node:net';
import { createServer } from 'node:https';
import { WebSocketServer, type WebSocket } from 'ws';
import { MIN_PROTOCOL_VERSION, SERVER_CLOSE_CODES, SOURCE_URL, parseClientMessage, type ClientMessage, type SpaceSeed, type SpaceSnapshot } from '@chickadee/shared';
import {
  JOIN_DEADLINE_MS,
  MAX_CONNECTIONS,
  MAX_WS_PAYLOAD,
  type SignalingConfig,
} from './config';
import { ROSTER_EXPIRY_MS, isKnownSpace, resetState, send, serverInfo, spaceBanners, spaceConnections, spaceFallbacks, spaceLedgers, spaceLockGrace, spaceNames, spaceOwnerChains, spaceOwners, spaceRoomsRev, spaceUiAccents, spaces as roomLists, switchOn, touchStickySpace, type Connection } from './state';
import { isLoopbackAddress, resolveClientIp } from './logic';
import { provesIdentity } from './identity';
import { createConnectionGuards } from './guards';
import { handleDisconnect, handleJoin } from './handlers/room';
import { adoptLedger, setSpaceFallbacks } from './handlers/moderation';
import { adoptSpaceSeed } from './stickySpace';
import { dispatchClientMessage } from './handlers/dispatch';
import { publishHostAddresses } from './handlers/hosts';
import { countStat, observeConnections, startStatsLog } from './stats';

export interface RunningSignalingServer {
  port: number;
  /**
   * Binding is asynchronous and ws reports failure as an 'error' EVENT rather
   * than a throw, so without this a caller sees a successful-looking return and
   * then takes an unhandled 'error' that kills the process. An embedder scanning
   * for a free port must await it.
   */
  ready: Promise<void>;
  close: () => Promise<void>;
  /** Closes every connection of a Space this server no longer hosts with 1008, which is no refusal, so each client walks on. */
  drop(spaceId: string): void;
  /** Clears the unsigned Space state a seed fills (rooms, name, banner, accent), so the next seed adopts the record's; owner, ledger, bans and connections stay. */
  forget(spaceId: string): void;
  /** Each Space becomes known with what its host recorded (owner, ledger, backups, name, rooms, banner, accent), each adopted only if the server holds none, as a join or a re-seed would. */
  seed(spaces: SpaceSeed[]): void;
  /** What the server holds of a Space now, null when it knows nothing of it; the host's record follows it. */
  snapshot(spaceId: string): SpaceSnapshot | null;
  /** The host's own addresses as the Space's backup list, as the owner's `set-space-fallbacks` would set it: refused while the ledger lists hosts. */
  setFallbacks(spaceId: string, urls: string[]): void;
}

/**
 * A factory rather than import-time side effects because the server is embedded
 * as well as deployed: the desktop app runs it in-process as a local backup,
 * which needs a chosen port and a real shutdown.
 *
 * Module-level state in ./state means ONE server per process: callers that stop
 * and restart must go through close(), which resets it.
 */
export function startSignalingServer(config: SignalingConfig): RunningSignalingServer {
  const { port, joinSecret, allowedOrigins, trustProxy = true, hosted, tls, maxConnections = MAX_CONNECTIONS } = config;
  serverInfo.sourceUrl = config.sourceUrl ?? SOURCE_URL;
  serverInfo.backup = hosted?.backup ?? (() => false);
  serverInfo.changed = hosted?.changed ?? (() => {});

  // ws forwards this server's 'listening' and 'error', so `ready` and the lifelong error listener below hold for it too.
  // A plain request gets the 426 ws's own server answers, rather than hanging until a timeout.
  const secure = tls
    ? createServer({ cert: tls.cert, key: tls.key }, (_req, res) => res.writeHead(426, { 'Content-Type': 'text/plain' }).end(STATUS_CODES[426]))
    : null;
  const wss = new WebSocketServer({
    ...(secure ? { server: secure } : { port }),
    maxPayload: MAX_WS_PAYLOAD,
    // Optional Origin allowlist; empty = allow all (Electron sends no Origin).
    verifyClient: allowedOrigins.length === 0
      ? undefined
      : ({ origin }: { origin: string }) => !origin || allowedOrigins.includes(origin),
  });

  secure?.listen(port);
  const alive = new WeakMap<WebSocket, boolean>();

  const guards = createConnectionGuards();
  // Before TLS, so a refused connection costs a socket destroy, not a handshake. Only the in-app server terminates TLS;
  // a deployed one sits behind a proxy whose address every socket would share.
  secure?.on('connection', (tcp: Socket) => {
    if (isLoopbackAddress(tcp.remoteAddress) || guards.admitConnection(tcp.remoteAddress ?? 'unknown')) return;
    countStat('rejectConnRate');
    tcp.destroy();
  });

  wss.on('connection', (socket, req) => {
    // Refuse rather than degrade: everyone already connected keeps working
    // instead of the whole process sliding into swap/OOM. Both refusals terminate:
    // a closed-but-unanswered socket stays in wss.clients and fills the cap itself.
    if (wss.clients.size > maxConnections) {
      countStat('rejectCapacity');
      socket.terminate();
      return;
    }

    const ip = resolveClientIp(req.headers['x-forwarded-for'] as string | undefined, req.socket.remoteAddress, trustProxy);
    const slot = guards.admitIp(ip);
    if (!slot.admitted) {
      countStat('rejectPerIp');
      socket.terminate();
      return;
    }
    const releaseIp = slot.release;
    observeConnections(wss.clients.size);

    // A connection has no identity until it sends a valid `join`, which signs this nonce and the host it
    // dialed: a join captured on another socket, or by another host, proves nothing here.
    let conn: Connection | null = null;
    const nonce = randomBytes(32).toString('base64url');
    const host = (req.headers.host ?? '').toLowerCase();
    // The socket's address, never a header: nothing proxies the embedded server, so a header is the client's own word.
    const reaches = (spaceId: string): boolean => !hosted || isLoopbackAddress(req.socket.remoteAddress) || hosted.serves(spaceId);
    // Asked only of another machine, for a Space nobody is live in here: this PC's own client reaches it only after failing every higher host itself.
    const gated = (spaceId: string): boolean => !!hosted?.standby && !isLoopbackAddress(req.socket.remoteAddress) && !spaceConnections.get(spaceId)?.size;
    let joining = false;
    // What the client sent behind a join that waits on the gate (its Local Peer's replay): handled in order once the join lands.
    const held: ClientMessage[] = [];
    send(socket, { type: 'challenge', nonce });
    // terminate, not close: an unanswered close frame would leave the socket holding its slot.
    const joinDeadline = setTimeout(() => socket.terminate(), JOIN_DEADLINE_MS);
    alive.set(socket, true);
    socket.on('pong', () => alive.set(socket, true));

    socket.on('message', (data) => {
      // A socket the server closed (ban, kick, ghost eviction) keeps delivering until its close lands; it has already been disconnected.
      if (socket.readyState !== socket.OPEN) return;
      // Before any parsing work.
      const bytes = Array.isArray(data) ? data.reduce((n, b) => n + b.byteLength, 0) : data.byteLength;
      if (guards.isRateLimited(socket, bytes)) {
        if (socket.readyState === socket.OPEN) countStat('rejectRateLimit');
        socket.close(1008, 'rate limit exceeded');
        return;
      }

      const msg = parseClientMessage(data.toString());
      if (!msg) return;
      if (joining && msg.type !== 'ping') held.push(msg);
      else void handle(msg);
    });

    const handle = async (msg: ClientMessage): Promise<void> => {
      // Uncaught, a throw here exits the process, and every Space's in-memory state with it.
      try {
        if (msg.type === 'ping') {
          send(socket, { type: 'pong' });
          return;
        }

        // Answerable before/without joining. On a secret mismatch, report `false`
        // rather than leaking existence to an unauthorized prober. A socket that has not joined gets one answer and
        // is closed, here and on a refused join: every further request would cost another check (a signature on
        // `host-addresses` and `join`), and an honest prober or joiner sends one.
        if (msg.type === 'check-space') {
          const authorized = !joinSecret || msg.secret === joinSecret;
          const exists = authorized && !!msg.spaceId && reaches(msg.spaceId) && isKnownSpace(msg.spaceId);
          // A standby answers a probe with no answer, which every client version reads as unreachable.
          if (exists && gated(msg.spaceId) && (await hosted!.standby!(msg.spaceId).catch(() => false))) {
            socket.close(1008, 'Standing by for a higher-ranked host.');
            return;
          }
          send(socket, {
            type: 'space-status',
            spaceId: msg.spaceId,
            exists,
            ...(exists ? {} : { reason: authorized ? 'not-found' : 'wrong-secret' }),
          });
          if (!conn) socket.close(1000);
          return;
        }

        if (msg.type === 'host-addresses') {
          send(socket, { type: 'host-addresses-ack', spaceId: msg.spaceId, accepted: reaches(msg.spaceId) && publishHostAddresses(msg) });
          if (!conn) socket.close(1000);
          return;
        }

        if (msg.type === 'join') {
          if (conn) return; // already joined; ignore duplicate joins
          if (joinSecret && msg.secret !== joinSecret) {
            countStat('rejectSecret');
            socket.close(SERVER_CLOSE_CODES.joinSecret, 'Wrong or missing join secret.');
            return;
          }
          if (msg.protocol < MIN_PROTOCOL_VERSION) {
            countStat('rejectOutdated');
            socket.close(SERVER_CLOSE_CODES.outdated, 'This server needs a newer Chickadee.');
            return;
          }
          if (!reaches(msg.spaceId)) {
            countStat('rejectNotHosted');
            // Not a final code: the client's endpoint walk moves on to the Space's next server.
            socket.close(1008, 'This server does not host that Space.');
            return;
          }
          if (gated(msg.spaceId)) {
            joining = true;
            const standby = await hosted!.standby!(msg.spaceId).catch(() => false);
            joining = false;
            if (socket.readyState !== socket.OPEN || conn) return;
            if (standby) {
              socket.close(1008, 'Standing by for a higher-ranked host.');
              return;
            }
          }
          if (!provesIdentity({ userId: msg.userId, proof: msg.proof, nonce, host, spaceId: msg.spaceId })) {
            countStat('rejectIdentity');
            send(socket, { type: 'join-denied', spaceId: msg.spaceId, reason: 'identity-conflict' });
            socket.close(1008, 'Join refused.');
            return;
          }
          // A backup taking over starts with an empty roster: a locked Space admits its members for the roster window from that moment.
          if (hosted?.backup?.(msg.spaceId) && !spaceConnections.get(msg.spaceId)?.size && switchOn(msg.spaceId, 'locked')) {
            spaceLockGrace.set(msg.spaceId, Date.now() + ROSTER_EXPIRY_MS);
          }
          conn = handleJoin(socket, msg);
          if (!conn) {
            // ws ignores this on a socket the refusal already closed (a full sticky table).
            socket.close(1008, 'Join refused.');
            return;
          }
          clearTimeout(joinDeadline);
          countStat('joins');
          hosted?.joined?.(req.socket.remoteAddress ?? '');
          // Each runs to its first await before the next starts, so they keep the order they were sent in.
          for (const queued of held.splice(0)) void handle(queued);
          return;
        }

        if (!conn) return; // must join before doing anything else

        dispatchClientMessage(conn, msg);
      } catch (err) {
        console.error(`[message] "${msg.type}" threw and was dropped:`, err);
      }
    };

    socket.on('close', () => {
      clearTimeout(joinDeadline);
      releaseIp();
      if (conn) handleDisconnect(conn);
    });

    socket.on('error', () => {
      releaseIp();
      if (conn) handleDisconnect(conn);
    });
  });

  // The 'error' listener stays attached for the server's whole life: after
  // binding, an 'error' event with no listener is fatal in Node, so a transient
  // post-bind error must be logged rather than left to terminate the process.
  let settle: { resolve: () => void; reject: (err: Error) => void } | null = null;
  const ready = new Promise<void>((resolve, reject) => {
    settle = { resolve, reject };
  });
  wss.once('listening', () => {
    settle?.resolve();
    settle = null;
  });
  wss.on('error', (err) => {
    if (settle) {
      settle.reject(err);
      settle = null;
      return;
    }
    console.error('[signaling] server error:', err);
  });

  // Terminating fires 'close' -> handleDisconnect -> peer-left, so dead peers go
  // promptly instead of lingering until TCP timeout. 10s (silent death detected
  // in 10-20s) is safe because protocol pongs are auto-replied by the client's
  // network stack, never its (possibly busy/minimized) JS thread.
  const heartbeat = setInterval(() => {
    observeConnections(wss.clients.size);
    for (const client of wss.clients) {
      if (alive.get(client) === false) {
        client.terminate();
        continue;
      }
      alive.set(client, false);
      client.ping();
    }
  }, 10_000);

  const stopStats = startStatsLog();
  wss.on('close', () => {
    clearInterval(heartbeat);
    stopStats();
  });

  void ready.then(() => console.log(`Chickadee signaling server listening on :${port}`)).catch(() => {
    /* the caller owns the failure via `ready` */
  });

  return {
    port,
    ready,
    drop(spaceId) {
      for (const c of [...(spaceConnections.get(spaceId)?.values() ?? [])]) c.socket.close(1008, 'This server does not host that Space.');
    },
    forget(spaceId) {
      roomLists.delete(spaceId);
      spaceRoomsRev.delete(spaceId);
      spaceNames.delete(spaceId);
      spaceBanners.delete(spaceId);
      spaceUiAccents.delete(spaceId);
    },
    seed(spaces) {
      for (const seed of spaces) {
        const { id, ownerId, ownerChain, rooms } = seed;
        touchStickySpace(id);
        adoptSpaceSeed(id, { ownerId, ownerChain: ownerChain ?? [] });
        // The ledger needs the recorded owner first, and its composed backups must be held before the seeded list is considered.
        if (seed.ledger) adoptLedger(id, seed.ledger, false);
        adoptSpaceSeed(id, { fallbackUrls: seed.fallbackUrls, spaceNameBox: seed.spaceNameBox, rooms, bannerBox: seed.bannerBox, uiAccentBox: seed.uiAccentBox, setBy: ownerId ?? '' });
      }
    },
    snapshot(id) {
      if (!isKnownSpace(id)) return null;
      const ownerChain = spaceOwnerChains.get(id);
      const ledger = spaceLedgers.get(id);
      return {
        id,
        ownerId: spaceOwners.get(id) ?? null,
        ...(ownerChain ? { ownerChain } : {}),
        ...(ledger ? { ledger } : {}),
        fallbackUrls: spaceFallbacks.get(id) ?? [],
        rooms: roomLists.get(id) ?? [],
        spaceNameBox: spaceNames.get(id),
        bannerBox: spaceBanners.get(id)?.box,
        uiAccentBox: spaceUiAccents.has(id) ? spaceUiAccents.get(id)! : undefined,
      };
    },
    setFallbacks(spaceId, urls) {
      setSpaceFallbacks(spaceId, urls, 'host');
    },
    close: () =>
      new Promise<void>((resolve) => {
        // terminate(), not close(): a graceful close waits on each peer's closing
        // handshake, and a host toggling this off wants the port free now.
        for (const client of wss.clients) client.terminate();
        wss.close(() => {
          // Module-level state, so a restart in the same process would otherwise
          // inherit the previous run's maps and its pending cleanup timeouts.
          resetState();
          // ws closes only a server it made itself.
          if (!secure) return resolve();
          secure.closeAllConnections();
          secure.close(() => resolve());
        });
      }),
  };
}
