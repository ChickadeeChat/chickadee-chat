import type { TLSSocket } from 'node:tls';
import { WebSocket } from 'ws';
import {
  MAX_HOST_ADDRESSES,
  fingerprintOf,
  hostAddressStatement,
  isPrimaryHost,
  ledgerGrants,
  parseServerMessage,
  sanitizeSignalingEndpoints,
  type ClientMessage,
  type ServerMessage,
  type SpaceInfo,
} from '@chickadee/shared';
import { fingerprintOfDer } from './hostTlsLogic';
import { signAs } from './identityLogic';
import { higherHostAddresses, PUBLISH_RETRY_MS, PUBLISH_TIMEOUT_MS, publishTargets, STANDBY_CACHE_MS, STANDBY_PROBE_MS } from './localSignalingLogic';

type HostAddressesMessage = Extract<ClientMessage, { type: 'host-addresses' }>;

/** One request over a throwaway socket: what `read` takes from the first reply it recognizes, else `failed`; a hosted address passes only with its own certificate. */
function askOnce<T>(url: string, message: object, read: (msg: ServerMessage) => T | undefined, failed: T, ms: number): Promise<T> {
  return new Promise((resolve) => {
    const fp = fingerprintOf(url);
    let settled = false;
    let socket: WebSocket;
    const done = (result: T): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => done(failed), ms);
    try {
      // A hosted certificate is self-signed: it is trusted by the fingerprint its address names, checked on the handshake below.
      socket = new WebSocket(url, fp ? { rejectUnauthorized: false } : {});
    } catch {
      done(failed);
      return;
    }
    socket.once('upgrade', (res) => {
      const der = (res.socket as TLSSocket).getPeerCertificate().raw;
      if (fp && (!der || fingerprintOfDer(der) !== fp)) done(failed);
    });
    socket.once('open', () => socket.send(JSON.stringify(message)));
    socket.on('message', (data) => {
      const msg = parseServerMessage(data.toString());
      const result = msg ? read(msg) : undefined;
      if (result !== undefined) done(result);
    });
    socket.once('error', () => done(failed));
    socket.once('close', () => done(failed));
  });
}

const spaceAnswersAt = (url: string, spaceId: string): Promise<boolean> =>
  askOnce(url, { type: 'check-space', spaceId }, (msg) => (msg.type === 'space-status' && msg.spaceId === spaceId ? msg.exists : undefined), false, STANDBY_PROBE_MS);

/** True only when the server's ack accepted the addresses. */
const publishAt = (url: string, msg: HostAddressesMessage): Promise<boolean> =>
  askOnce(url, msg, (reply) => (reply.type === 'host-addresses-ack' && reply.spaceId === msg.spaceId ? reply.accepted : undefined), false, PUBLISH_TIMEOUT_MS);

/** The standby probe and the signed publishing of this PC's addresses; `own` is this PC's server address, null while it is not running. */
export function createHostAnnouncer({
  served,
  self,
  own,
}: {
  served: () => SpaceInfo[];
  self: () => { userId: string; identitySeed: string; fp: string };
  own: () => string | null;
}): { standsBy(spaceId: string): Promise<boolean>; announce(urls: string[]): void; reset(): void } {
  const isPrimary = (space: SpaceInfo): boolean => isPrimaryHost(space.ledger, !!space.hosted, self().userId, self().fp);
  // Per Space, whether a host ranked above this PC holds it, and when that was asked.
  const standbyAnswers = new Map<string, { at: number; answer: Promise<boolean> }>();
  // Per Space, the targets and addresses last accepted (or being sent), so an unchanged repeat is skipped.
  const published = new Map<string, string>();
  let lastUrls: string[] = [];
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  /** A non-primary host stands by while any host ranked above it says the Space exists there; the primary never does. */
  function standsBy(spaceId: string): Promise<boolean> {
    const space = served().find((s) => s.id === spaceId);
    if (!space || isPrimary(space)) return Promise.resolve(false);
    const held = standbyAnswers.get(spaceId);
    if (held && Date.now() - held.at < STANDBY_CACHE_MS) return held.answer;
    const urls = higherHostAddresses(space, self().fp);
    const answer = Promise.all(urls.map((url) => spaceAnswersAt(url, spaceId))).then((answers) => answers.includes(true));
    standbyAnswers.set(spaceId, { at: Date.now(), answer });
    return answer;
  }

  /** Signs and sends this PC's addresses for each Space whose ledger grants it, so a closed window still publishes them. */
  async function send(urls: string[]): Promise<void> {
    const { userId, identitySeed, fp } = self();
    const list = sanitizeSignalingEndpoints(urls).slice(0, MAX_HOST_ADDRESSES);
    const granted = served().filter((space) => ledgerGrants(space.ledger, userId, fp));
    // A grant that comes back is published again in full.
    for (const id of published.keys()) if (!granted.some((space) => space.id === id)) published.delete(id);
    const ownUrl = own();
    if (ownUrl === null || list.length === 0) return;
    let refused = false;
    await Promise.all(
      granted.map(async (space) => {
        const targets = publishTargets(space, isPrimary(space), fp, ownUrl);
        const key = JSON.stringify([list, targets]);
        if (published.get(space.id) === key) return;
        published.set(space.id, key);
        try {
          const seq = Date.now();
          const sig = signAs(userId, identitySeed, hostAddressStatement(space.id, fp, seq, list));
          const msg: HostAddressesMessage = { type: 'host-addresses', spaceId: space.id, userId, fp, seq, urls: list, sig };
          for (const target of targets) if (await publishAt(target, msg)) return;
        } catch {
          // falls through to the retry
        }
        if (published.get(space.id) === key) published.delete(space.id);
        refused = true;
      }),
    );
    if (refused && !retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        if (own() !== null) void send(lastUrls);
      }, PUBLISH_RETRY_MS);
    }
  }

  return {
    standsBy,
    announce(urls) {
      lastUrls = urls;
      void send(urls);
    },
    reset() {
      standbyAnswers.clear();
      published.clear();
      clearTimeout(retryTimer);
      retryTimer = undefined;
    },
  };
}
