import { normalizeEndpoint, parseServerMessage, type ClientMessage } from '@chickadee/shared';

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
 * Non-mutating Space existence probe over a throwaway socket: deliberately
 * independent of useSignaling's persistent connection (its own WebSocket, never
 * socketRef) so probing can't disturb an active call. Resolves from the
 * server's `space-status` reply, or 'unreachable' if the server can't be
 * reached within the timeout.
 */
export function verifySpaceAt(
  spaceId: string,
  signalingUrl: string,
  secret?: string,
): Promise<SpaceVerifyResult> {
  return new Promise((resolve) => {
    let settled = false;
    let probe: WebSocket;
    const finish = (result: SpaceVerifyResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Detach handlers before closing so a late close/error can't re-resolve.
      probe.onopen = null;
      probe.onmessage = null;
      probe.onerror = null;
      probe.onclose = null;
      try {
        probe.close();
      } catch {
        /* already closing */
      }
      resolve(result);
    };

    const timer = setTimeout(() => finish('unreachable'), VERIFY_TIMEOUT_MS);

    try {
      probe = new WebSocket(signalingUrl);
    } catch {
      clearTimeout(timer);
      resolve('unreachable');
      return;
    }

    probe.onopen = () => {
      probe.send(JSON.stringify({ type: 'check-space', spaceId, secret: joinSecretFor(signalingUrl, secret) }));
    };
    probe.onmessage = (event) => {
      const msg = parseServerMessage(String(event.data));
      if (msg && msg.type === 'space-status' && msg.spaceId === spaceId) {
        finish(msg.exists ? 'exists' : (msg.reason ?? 'refused'));
      }
    };
    probe.onerror = () => finish('unreachable');
    probe.onclose = () => finish('unreachable');
  });
}

/** Sends a host's signed addresses over a throwaway socket, like `verifySpaceAt`; true only when the server's ack accepted them. */
export function publishHostAt(url: string, msg: Extract<ClientMessage, { type: 'host-addresses' }>): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let socket: WebSocket;
    const finish = (accepted: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        /* already closing */
      }
      resolve(accepted);
    };

    const timer = setTimeout(() => finish(false), VERIFY_TIMEOUT_MS);

    try {
      socket = new WebSocket(url);
    } catch {
      clearTimeout(timer);
      resolve(false);
      return;
    }

    socket.onopen = () => socket.send(JSON.stringify(msg));
    socket.onmessage = (event) => {
      const reply = parseServerMessage(String(event.data));
      if (reply && reply.type === 'host-addresses-ack' && reply.spaceId === msg.spaceId) finish(reply.accepted);
    };
    socket.onerror = () => finish(false);
    socket.onclose = () => finish(false);
  });
}
