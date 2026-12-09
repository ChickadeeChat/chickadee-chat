import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { WebSocket } from 'ws';
import { MIN_PROTOCOL_VERSION, SERVER_CLOSE_CODES, type ClientMessage } from '@chickadee/shared';
import { JOIN_DEADLINE_MS, type SignalingConfig } from './config';
import { isKnownSpace, openLockGrace, send, spaceConnections, switchOn, type Connection } from './state';
import { isLoopbackAddress } from './logic';
import { provesIdentity } from './identity';
import { endConnection, handleJoin } from './handlers/room';
import { dispatchClientMessage } from './handlers/dispatch';
import { publishHostAddresses } from './handlers/hosts';
import { countStat } from './stats';

/** One socket's life from its challenge to its end: what it may ask before joining, the join, and routing after it. */
export function openSocketSession(
  socket: WebSocket,
  from: { address: string | undefined; host: string },
  ctx: { joinSecret: string; hosted?: SignalingConfig['hosted'] },
): { receive(msg: ClientMessage): void; ended(dropped: boolean): void } {
  const { joinSecret, hosted } = ctx;
  const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();
  // Over digests, so neither the time taken nor a length check tells a guesser how much of the secret it matched.
  const secretMatches = (secret: string | undefined): boolean => !joinSecret || timingSafeEqual(sha256(secret ?? ''), sha256(joinSecret));
  const { host } = from;
  // A connection has no identity until it sends a valid `join`, which signs this nonce and the host it
  // dialed: a join captured on another socket, or by another host, proves nothing here.
  let conn: Connection | null = null;
  const nonce = randomBytes(32).toString('base64url');
  // The socket's address, never a header: nothing proxies the embedded server, so a header is the client's own word.
  const reaches = (spaceId: string): boolean => !hosted || isLoopbackAddress(from.address) || hosted.serves(spaceId);
  // Asked only of another machine, for a Space nobody is live in here: this PC's own client reaches it only after failing every higher host itself.
  const gated = (spaceId: string): boolean => !!hosted?.standby && !isLoopbackAddress(from.address) && !spaceConnections.get(spaceId)?.size;
  let joining = false;
  // What the client sent behind a join that waits on the gate (its Local Peer's replay): handled in order once the join lands.
  const held: ClientMessage[] = [];
  send(socket, { type: 'challenge', nonce });
  // terminate, not close: an unanswered close frame would leave the socket holding its slot.
  const joinDeadline = setTimeout(() => socket.terminate(), JOIN_DEADLINE_MS);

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
        const authorized = secretMatches(msg.secret);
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
        if (!secretMatches(msg.secret)) {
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
          openLockGrace(msg.spaceId);
        }
        conn = handleJoin(socket, msg);
        if (!conn) {
          // ws ignores this on a socket the refusal already closed (a full sticky table).
          socket.close(1008, 'Join refused.');
          return;
        }
        clearTimeout(joinDeadline);
        countStat('joins');
        hosted?.joined?.(from.address ?? '');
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

  return {
    receive(msg) {
      // A socket the server closed (ban, kick, ghost eviction) keeps delivering until its close lands; it has already been disconnected.
      if (socket.readyState !== socket.OPEN) return;
      if (joining && msg.type !== 'ping') held.push(msg);
      else void handle(msg);
    },
    ended(dropped) {
      clearTimeout(joinDeadline);
      if (conn) endConnection(conn, dropped ? 'dropped' : 'closed');
    },
  };
}
