import { parseServerMessage } from '@chickadee/shared';

export type SpaceVerifyResult = 'exists' | 'not-found' | 'unreachable';

const VERIFY_TIMEOUT_MS = 8_000;

/**
 * Probe every configured endpoint at once and combine the answers.
 *
 * All of them, not just the primary: during a signaling outage a group fails
 * over to a backup, so a Space joined by invite code may only exist there. Any
 * endpoint reporting it wins; 'not-found' means at least one server answered
 * and none of them had it; 'unreachable' means none answered at all, which is
 * the distinction that decides whether the user sees "no such Space" or "can't
 * reach the server".
 *
 * Probes run in parallel rather than in sequence: each is a throwaway socket
 * with its own timeout, and walking them one at a time would cost the full
 * VERIFY_TIMEOUT_MS per dead endpoint at exactly the moment (an outage) when
 * one is most likely to be dead.
 */
export async function verifySpace(
  spaceId: string,
  signalingUrls: readonly string[],
  secret?: string,
): Promise<SpaceVerifyResult> {
  if (signalingUrls.length === 0) return 'unreachable';
  const results = await Promise.all(
    signalingUrls.map((url) => verifySpaceAt(spaceId, url, secret)),
  );
  if (results.includes('exists')) return 'exists';
  return results.includes('not-found') ? 'not-found' : 'unreachable';
}

/**
 * Non-mutating Space existence probe over a throwaway socket: deliberately
 * independent of useSignaling's persistent connection (its own WebSocket, never
 * socketRef) so probing can't disturb an active call. Resolves
 * 'exists'/'not-found' from the server's `space-status` reply, or 'unreachable'
 * if the server can't be reached within the timeout.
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
      probe.send(JSON.stringify({ type: 'check-space', spaceId, secret: secret || (window.chickadee?.joinSecret ?? '') }));
    };
    probe.onmessage = (event) => {
      const msg = parseServerMessage(String(event.data));
      if (msg && msg.type === 'space-status' && msg.spaceId === spaceId) {
        finish(msg.exists ? 'exists' : 'not-found');
      }
    };
    probe.onerror = () => finish('unreachable');
    probe.onclose = () => finish('unreachable');
  });
}
