import { normalizeEndpoint, parseServerMessage, type ClientMessage, type ServerMessage } from '@chickadee/shared';

/** The Space's own secret, else this build's, which goes only to this build's servers: an invite code can name any server. */
export function joinSecretFor(url: string, spaceSecret?: string): string {
  if (spaceSecret) return spaceSecret;
  const own = [window.chickadee?.signalingUrl ?? '', ...(window.chickadee?.fallbackSignalingUrls ?? [])].map(normalizeEndpoint);
  const target = normalizeEndpoint(url);
  return target && own.includes(target) ? (window.chickadee?.joinSecret ?? '') : '';
}

/** `refused` is an older server's bare `exists: false`, which cannot say whether the Space is unknown, empty or behind a secret. */
export type SpaceVerifyResult = 'exists' | 'not-found' | 'wrong-secret' | 'refused' | 'unreachable';

// A wrong secret or an older server's refusal may hide the Space on that server, so either outranks another's not-found.
const PRECEDENCE: readonly SpaceVerifyResult[] = ['exists', 'wrong-secret', 'refused', 'not-found', 'unreachable'];

/** One answer from several endpoints' answers: the most telling one. */
export function combineVerifyResults(results: readonly SpaceVerifyResult[]): SpaceVerifyResult {
  return PRECEDENCE.find((result) => results.includes(result)) ?? 'unreachable';
}

const VERIFY_TIMEOUT_MS = 8_000;

/**
 * Probe every configured endpoint at once and combine the answers.
 *
 * All of them, not just the primary: during a signaling outage a group fails
 * over to a backup, so a Space joined by invite code may only exist there. Any
 * endpoint reporting it wins; 'unreachable' means none answered at all.
 *
 * Probes run in parallel rather than in sequence: each is a throwaway socket
 * with its own timeout, and walking them one at a time would cost the full
 * VERIFY_TIMEOUT_MS per dead endpoint at exactly the moment (an outage) when
 * one is most likely to be dead.
 *
 * `found` is the endpoints that answered `exists`, in input order, so a join can pin one that answered.
 */
export async function verifySpace(
  spaceId: string,
  signalingUrls: readonly string[],
  secret?: string,
): Promise<{ result: SpaceVerifyResult; found: string[] }> {
  const results = await Promise.all(signalingUrls.map((url) => verifySpaceAt(spaceId, url, secret)));
  return { result: combineVerifyResults(results), found: signalingUrls.filter((_, i) => results[i] === 'exists') };
}

/** Races one host's addresses: the first that answers `exists` wins without waiting for the rest, so a dead one costs nothing; null once all answered otherwise. */
export function firstFound(spaceId: string, urls: readonly string[], secret?: string): Promise<string | null> {
  return new Promise((resolve) => {
    let pending = urls.length;
    if (pending === 0) resolve(null);
    for (const url of urls) {
      void verifySpaceAt(spaceId, url, secret).then((result) => {
        if (result === 'exists') resolve(url);
        else if (--pending === 0) resolve(null);
      });
    }
  });
}

/**
 * One request over a throwaway socket: deliberately independent of useSignaling's persistent connection (its own
 * WebSocket, never socketRef) so a probe can't disturb an active call. Resolves with what `read` takes from the first
 * reply it recognizes, or `failed` if the server can't be reached, closes, or stays silent past the timeout.
 */
function askOnce<T>(url: string, message: ClientMessage, read: (reply: ServerMessage) => T | undefined, failed: T): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    let socket: WebSocket;
    const finish = (result: T): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Detach handlers before closing so a late close/error can't re-resolve.
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        /* already closing */
      }
      resolve(result);
    };

    const timer = setTimeout(() => finish(failed), VERIFY_TIMEOUT_MS);

    try {
      socket = new WebSocket(url);
    } catch {
      clearTimeout(timer);
      resolve(failed);
      return;
    }

    socket.onopen = () => socket.send(JSON.stringify(message));
    socket.onmessage = (event) => {
      const reply = parseServerMessage(String(event.data));
      const result = reply ? read(reply) : undefined;
      if (result !== undefined) finish(result);
    };
    socket.onerror = () => finish(failed);
    socket.onclose = () => finish(failed);
  });
}

/** Non-mutating Space existence probe: the server's `space-status` reply, or 'unreachable'. */
export function verifySpaceAt(spaceId: string, signalingUrl: string, secret?: string): Promise<SpaceVerifyResult> {
  return askOnce<SpaceVerifyResult>(
    signalingUrl,
    { type: 'check-space', spaceId, secret: joinSecretFor(signalingUrl, secret) },
    (reply) => (reply.type === 'space-status' && reply.spaceId === spaceId ? (reply.exists ? 'exists' : (reply.reason ?? 'refused')) : undefined),
    'unreachable',
  );
}

/** Sends a host's signed addresses; true only when the server's ack accepted them. */
export function publishHostAt(url: string, msg: Extract<ClientMessage, { type: 'host-addresses' }>): Promise<boolean> {
  return askOnce(url, msg, (reply) => (reply.type === 'host-addresses-ack' && reply.spaceId === msg.spaceId ? reply.accepted : undefined), false);
}
