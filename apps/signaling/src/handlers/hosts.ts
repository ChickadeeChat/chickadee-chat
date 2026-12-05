import { MAX_HOST_ADDRESSES, MAX_SPACE_FALLBACKS, fingerprintOf, hostAddressStatement, isLoopbackEndpoint, type ClientMessage } from '@chickadee/shared';
import { broadcastSpace, spaceFallbacks, spaceHostAddresses, spaceLedgers, writeFallbacks } from '../state';
import { signedBy } from '../identity';
import { logTag } from '../logTag';

/**
 * A granted host's own addresses, kept when the ledger grants that `{ userId, fp }`, the host signed them, each is a
 * `wss:` address naming that certificate and none is loopback, and `seq` is above the one held. A member can poison
 * no other host's entries, and a server can add dead ends only under a fingerprint the owner granted.
 */
export function publishHostAddresses(msg: Extract<ClientMessage, { type: 'host-addresses' }>): boolean {
  const { spaceId, userId, fp, seq, urls, sig } = msg;
  const granted = spaceLedgers.get(spaceId)?.hosts.flatMap((h) => ('userId' in h && h.fp === fp ? [h.userId] : [])) ?? [];
  // A certificate granted to two members is one host, and neither may speak for it.
  if (granted.length !== 1 || granted[0] !== userId) return false;
  if (urls.length > MAX_HOST_ADDRESSES || !urls.every((url) => fingerprintOf(url) === fp && !isLoopbackEndpoint(url))) return false;
  const held = spaceHostAddresses.get(spaceId)?.get(userId);
  if (held?.fp === fp && held.seq >= seq) return false;
  if (!signedBy(userId, hostAddressStatement(spaceId, fp, seq, urls), sig)) return false;
  const hosts = spaceHostAddresses.get(spaceId) ?? new Map<string, { fp: string; seq: number; urls: string[] }>();
  hosts.set(userId, { fp, seq, urls });
  spaceHostAddresses.set(spaceId, hosts);
  console.log(`[host-addresses] ${logTag(userId)} published ${urls.length} address(es) for space ${logTag(spaceId)}`);
  composeBackups(spaceId);
  return true;
}

/**
 * The Space's backup list from the ledger's hosts in rank order: a fixed server's address, else what that host last
 * published, else the addresses the list already held for its fingerprint. Stored and broadcast as `space-fallbacks-state`,
 * so a member on any build follows it. Until a granted host publishes, the list stays what the owner or a seed set.
 */
export function composeBackups(spaceId: string): void {
  const hosts = spaceLedgers.get(spaceId)?.hosts;
  const published = spaceHostAddresses.get(spaceId);
  if (!hosts?.length || !published) return;
  const held = spaceFallbacks.get(spaceId) ?? [];
  const list = hosts
    .flatMap((h) => {
      if ('url' in h) return [h.url];
      const own = published.get(h.userId);
      return own?.fp === h.fp ? own.urls : held.filter((url) => fingerprintOf(url) === h.fp);
    })
    .slice(0, MAX_SPACE_FALLBACKS);
  if (list.length === held.length && list.every((url, i) => url === held[i])) return;
  writeFallbacks(spaceId, list);
  broadcastSpace(spaceId, { type: 'space-fallbacks-state', spaceId, urls: list });
}
