import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_ID_LEN, clampString, parseClientMessage } from '@chickadee/shared';
import {
  MAX_CONNECTIONS,
  MAX_CONNECTIONS_PER_IP,
  MAX_WS_PAYLOAD,
  MSG_RATE_LIMIT,
  MSG_RATE_WINDOW_MS,
  type SignalingConfig,
} from './config';
import { resetState, send, spaceConnections, type Connection } from './state';
import { bumpRateWindow, resolveClientIp, type RateWindow } from './logic';
import { handleDisconnect, handleJoin, handleJoinRoom, relay } from './handlers/room';
import { relayFileMessage } from './handlers/fileTransfer';
import {
  handleAccentState,
  handleAvatarState,
  handleCamState,
  handleChat,
  handleDeafenState,
  handleMicState,
  handleScreenState,
  handleSinkState,
  handleSpeakingState,
  handleStatusState,
  handleVoiceState,
} from './handlers/mirrors';
import { handleClaimSpotlight, handleReleaseSpotlight } from './handlers/spotlight';
import {
  handleSoundboardManifestState,
  handleSoundboardTrigger,
  relaySoundboardFetchMessage,
} from './handlers/soundboard';
import { handleClaimOwnership, handleRenameSpace, handleSetBanner, handleUpdateRooms } from './handlers/spaceMeta';
import {
  handleBanUser,
  handleKickUser,
  handleSeedModeration,
  handleSetRoomLock,
  handleSetSpaceFallbacks,
  handleSetSpaceLock,
  handleTransferOwnership,
  handleUnbanUser,
} from './handlers/moderation';

/** A running server: the port actually bound, and a way to shut it down. */
export interface RunningSignalingServer {
  port: number;
  /**
   * Resolves once the port is actually bound; rejects if it can't be (most
   * often EADDRINUSE). Binding is asynchronous and ws reports failure as an
   * 'error' EVENT rather than a throw, so without this a caller would see a
   * successful-looking return and then take an unhandled 'error' that kills the
   * process. An embedder scanning for a free port needs to await this.
   */
  ready: Promise<void>;
  close: () => Promise<void>;
}

/**
 * Start a signaling server on `config.port`.
 *
 * A factory rather than import-time side effects because the server is embedded
 * as well as deployed: the desktop app runs it in-process as a local backup for
 * when the hosted one is down, which needs a chosen port and a real shutdown.
 * `index.ts` calls this once with the env config, so the Docker entry is
 * unchanged.
 *
 * NOTE: module-level state in ./state means ONE server per process. Callers
 * that stop and restart must go through close(), which resets it.
 */
export function startSignalingServer(config: SignalingConfig): RunningSignalingServer {
  const { port, joinSecret, allowedOrigins } = config;

  const wss = new WebSocketServer({
    port,
    // Cap a single inbound frame so a huge payload can't exhaust memory.
    maxPayload: MAX_WS_PAYLOAD,
    // Optional Origin allowlist; empty = allow all (Electron sends no Origin).
    verifyClient: allowedOrigins.length === 0
      ? undefined
      : ({ origin }: { origin: string }) => !origin || allowedOrigins.includes(origin),
  });

  /** Liveness tracking for the ws-level heartbeat (terminates dead sockets). */
  const alive = new WeakMap<WebSocket, boolean>();

  /** Per-connection sliding-window message counter for rate limiting. */
  const rate = new WeakMap<WebSocket, RateWindow>();

  /** Returns true (and the socket should be dropped) when a connection floods messages. */
  const isRateLimited = (socket: WebSocket): boolean => {
    const { window, limited } = bumpRateWindow(rate.get(socket), Date.now(), MSG_RATE_LIMIT, MSG_RATE_WINDOW_MS);
    rate.set(socket, window);
    return limited;
  };

  /**
   * Live socket count per client IP, for the per-IP connection cap.
   *
   * Counted here rather than in `verifyClient` on purpose: a rejection in
   * verifyClient never fires a 'connection' event, so an increment there would
   * have no matching decrement path and would leak on any handshake that failed
   * afterwards. Admitting the socket and closing it immediately costs one
   * handshake — bounded by the global cap below, and both the payload cap and
   * rate limiter still apply in the meantime.
   */
  const connectionsByIp = new Map<string, number>();

  wss.on('connection', (socket, req) => {
    // Refuse rather than degrade: past the global cap, everyone already connected
    // keeps working instead of the whole process sliding into swap/OOM.
    if (wss.clients.size > MAX_CONNECTIONS) {
      console.warn(`[connection] rejected: server at capacity (${MAX_CONNECTIONS})`);
      socket.close(1013, 'server at capacity');
      return;
    }

    const ip = resolveClientIp(req.headers['x-forwarded-for'] as string | undefined, req.socket.remoteAddress);
    const ipCount = (connectionsByIp.get(ip) ?? 0) + 1;
    if (ipCount > MAX_CONNECTIONS_PER_IP) {
      console.warn(`[connection] rejected: ${MAX_CONNECTIONS_PER_IP} concurrent connections already from one address`);
      socket.close(1013, 'too many connections');
      return;
    }
    connectionsByIp.set(ip, ipCount);

    let released = false;
    /** Drop this socket's slot exactly once, however the socket ends. */
    const releaseIp = (): void => {
      if (released) return;
      released = true;
      const remaining = (connectionsByIp.get(ip) ?? 1) - 1;
      if (remaining > 0) connectionsByIp.set(ip, remaining);
      else connectionsByIp.delete(ip);
    };

    // A connection has no identity until it sends a valid `join`.
    let conn: Connection | null = null;
    alive.set(socket, true);
    socket.on('pong', () => alive.set(socket, true));

    socket.on('message', (data) => {
      // Drop abusive senders before doing any parsing work.
      if (isRateLimited(socket)) {
        socket.close(1008, 'rate limit exceeded');
        return;
      }

      const msg = parseClientMessage(data.toString());
      if (!msg) return;

      // App-level liveness ping (lets the client detect a half-open socket).
      if (msg.type === 'ping') {
        send(socket, { type: 'pong' });
        return;
      }

      // Non-mutating existence probe — answerable before/without joining. A Space
      // "exists" only while it has ≥1 connected member. On a secret mismatch we
      // report `false` rather than leaking existence to an unauthorized prober.
      if (msg.type === 'check-space') {
        const spaceId = clampString(msg.spaceId, MAX_ID_LEN);
        const authorized = !joinSecret || msg.secret === joinSecret;
        send(socket, {
          type: 'space-status',
          spaceId,
          exists: authorized && !!spaceId && spaceConnections.has(spaceId),
        });
        return;
      }

      if (msg.type === 'join') {
        if (conn) return; // already joined; ignore duplicate joins
        // Optional shared-secret gate (private deployments). Silent reject on
        // mismatch — a legitimate client always carries the configured secret.
        if (joinSecret && msg.secret !== joinSecret) {
          console.warn('[join] rejected: missing/incorrect join secret');
          socket.close(1008, 'unauthorized');
          return;
        }
        conn = handleJoin(socket, msg);
        return;
      }

      if (!conn) return; // must join before doing anything else

      if (msg.type === 'join-room') {
        handleJoinRoom(conn, msg.room);
        return;
      }

      if (msg.type === 'offer' || msg.type === 'answer' || msg.type === 'ice-candidate' || msg.type === 'relink') {
        relay(conn, msg);
      } else if (
        msg.type === 'file-offer' ||
        msg.type === 'file-answer' ||
        msg.type === 'file-signal' ||
        msg.type === 'file-cancel'
      ) {
        relayFileMessage(conn, msg);
      } else if (msg.type === 'mic-state') {
        handleMicState(conn, msg.muted);
      } else if (msg.type === 'speaking-state') {
        handleSpeakingState(conn, msg.speaking);
      } else if (msg.type === 'cam-state') {
        handleCamState(conn, msg.on);
      } else if (msg.type === 'screen-state') {
        handleScreenState(conn, msg.streamId);
      } else if (msg.type === 'deafen-state') {
        handleDeafenState(conn, msg.deafened);
      } else if (msg.type === 'status-state') {
        handleStatusState(conn, msg.status, msg.customStatus);
      } else if (msg.type === 'avatar-state') {
        handleAvatarState(conn, msg.avatarDataUrl);
      } else if (msg.type === 'voice-state') {
        handleVoiceState(conn, msg.voicePreference);
      } else if (msg.type === 'sink-state') {
        handleSinkState(conn, msg.subscriptions, msg.wantsVideo);
      } else if (msg.type === 'claim-spotlight') {
        handleClaimSpotlight(conn, msg.kind === 'camera' ? 'camera' : 'screen', Boolean(msg.force));
      } else if (msg.type === 'release-spotlight') {
        handleReleaseSpotlight(conn);
      } else if (msg.type === 'accent-state') {
        handleAccentState(conn, msg.accentColor);
      } else if (msg.type === 'soundboard-manifest-state') {
        handleSoundboardManifestState(conn, msg.clips);
      } else if (msg.type === 'soundboard-trigger') {
        handleSoundboardTrigger(conn, msg.source, msg.clipId);
      } else if (
        msg.type === 'soundboard-fetch-request' ||
        msg.type === 'soundboard-fetch-signal' ||
        msg.type === 'soundboard-fetch-cancel'
      ) {
        relaySoundboardFetchMessage(conn, msg);
      } else if (msg.type === 'update-rooms') {
        handleUpdateRooms(conn, msg.rooms);
      } else if (msg.type === 'rename-space') {
        handleRenameSpace(conn, msg.newSpaceName);
      } else if (msg.type === 'claim-ownership') {
        handleClaimOwnership(conn);
      } else if (msg.type === 'set-banner') {
        handleSetBanner(conn, msg.bannerDataUrl);
      } else if (msg.type === 'kick-user') {
        handleKickUser(conn, msg.userId, msg.scope === 'space' ? 'space' : 'room');
      } else if (msg.type === 'ban-user') {
        handleBanUser(conn, msg.userId);
      } else if (msg.type === 'unban-user') {
        handleUnbanUser(conn, msg.userId);
      } else if (msg.type === 'set-room-lock') {
        handleSetRoomLock(conn, msg.room, msg.locked === true);
      } else if (msg.type === 'set-space-lock') {
        handleSetSpaceLock(conn, msg.locked === true);
      } else if (msg.type === 'set-space-fallbacks') {
        handleSetSpaceFallbacks(conn, msg.urls);
      } else if (msg.type === 'transfer-ownership') {
        handleTransferOwnership(conn, msg.toUserId);
      } else if (msg.type === 'seed-moderation') {
        handleSeedModeration(conn, msg.bannedUsers, msg.locked, msg.fallbackUrls);
      } else if (msg.type === 'chat') {
        handleChat(conn, msg.text, msg.reaction, msg.mid, msg.replyTo);
      }
    });

    socket.on('close', () => {
      releaseIp();
      if (conn) handleDisconnect(conn);
    });

    socket.on('error', () => {
      releaseIp();
      if (conn) handleDisconnect(conn);
    });
  });

  // ws-level heartbeat: ping every client; terminate any that didn't pong since
  // the last round. Terminating fires 'close' → handleDisconnect → peer-left, so
  // dead peers are cleaned up promptly instead of lingering until TCP timeout.
  // 10s (silent death detected in 10–20s) so survivors close dead links fast;
  // safe because protocol pongs are auto-replied by the client's network stack,
  // never its (possibly busy/minimized) JS thread.
  // Bridge the bind outcome into a promise. The 'error' listener stays attached
  // for the server's whole life: after binding, an 'error' event with no
  // listener is fatal in Node, so a transient post-bind error must be logged
  // rather than left to terminate the process.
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

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (alive.get(client) === false) {
        client.terminate();
        continue;
      }
      alive.set(client, false);
      client.ping();
    }
  }, 10_000);

  wss.on('close', () => clearInterval(heartbeat));

  void ready.then(() => console.log(`Chickadee signaling server listening on :${port}`)).catch(() => {
    /* the caller owns the failure via `ready` */
  });

  return {
    port,
    ready,
    close: () =>
      new Promise<void>((resolve) => {
        // terminate(), not close(): a graceful close waits on each peer's
        // closing handshake, and a host toggling this off wants the port free
        // now, not after a dead client's timeout.
        for (const client of wss.clients) client.terminate();
        wss.close(() => {
          // Rooms/spaces/timers are module-level, so a restart in the same
          // process would otherwise inherit the previous run's state and its
          // pending cleanup timeouts.
          resetState();
          resolve();
        });
      }),
  };
}
