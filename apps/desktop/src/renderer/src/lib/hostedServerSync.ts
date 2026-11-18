import { MAX_HOST_ADDRESSES, MAX_SPACE_FALLBACKS, fingerprintOf, hostAddressStatement, normalizeEndpoint, sanitizeSignalingEndpoints, type SpaceInfo } from '@chickadee/shared';
import { identityOf } from './identity';
import { readLocalHost, subscribeLocalHost } from './localHost';
import { readPresence, subscribePresence } from './presence';
import { onSettingChange, readSetting, store } from './settings';
import { ownsSpace, readActiveSpace } from './spaceRecord';
import { endpointsFor, isSpaceLive, saveSpaceFallbacks, spaceEndpoint } from './spaces';
import { publishHostAt } from './verifySpace';

/**
 * The host's addresses can change daily and every member's socket drops at that moment, and the new address cannot be
 * sent through the old one, so this PC keeps its addresses where members can find them. Once a Space's ledger grants this
 * PC (its owner's own host once anyone is granted, or a member's offered backup), it signs its addresses itself and sends
 * them on throwaway sockets, to its own server for a Space it hosts, else to the first server of the Space's walk that
 * accepts them. A hosted Space whose ledger does not grant this PC yet keeps the legacy path: the live owner saves every
 * address this PC has as the Space's backup list.
 */

const sent = new Map<string, string[]>();
/** Per Space, the addresses last accepted (or being sent), so an unchanged repeat is skipped. */
const published = new Map<string, string>();
let lastStatus = readPresence().status;

const normalized = (urls: readonly string[]): string[] => urls.flatMap((url) => normalizeEndpoint(url) ?? []);
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((url, i) => url === b[i]);

const grantsMe = (space: SpaceInfo): boolean =>
  !!space.ledger?.hosts.some((h) => 'userId' in h && h.userId === store.getUserId() && h.fp === readSetting('hostTls').fp);

async function publishAddresses(space: SpaceInfo, urls: string[]): Promise<void> {
  const fp = readSetting('hostTls').fp;
  const seq = Date.now();
  const sig = await identityOf(store.getUserId(), readSetting('identitySeed')).sign(hostAddressStatement(space.id, fp, seq, urls));
  const targets = space.hosted ? [spaceEndpoint(space) ?? ''] : endpointsFor(space.customSignalingUrl, space.fallbackSignalingUrls).filter((url) => fingerprintOf(url) !== fp);
  for (const target of targets) {
    if (await publishHostAt(target, { type: 'host-addresses', spaceId: space.id, userId: store.getUserId(), fp, seq, urls, sig })) return;
  }
  published.delete(space.id);
}

export function syncHostedServers(): void {
  const host = readLocalHost();
  if (!host.running) return;
  for (const space of readSetting('spaces')) {
    // A grant the owner removed is published again in full if it ever comes back.
    if (!grantsMe(space) || !((space.hosted && ownsSpace(space)) || space.backupHost)) {
      published.delete(space.id);
      continue;
    }
    const urls = sanitizeSignalingEndpoints(host.urls).slice(0, MAX_HOST_ADDRESSES);
    const key = JSON.stringify(urls);
    if (urls.length === 0 || published.get(space.id) === key) continue;
    published.set(space.id, key);
    void publishAddresses(space, urls).catch(() => published.delete(space.id));
  }

  const { space, isOwner } = readActiveSpace();
  if (!space?.hosted || !isOwner || grantsMe(space) || !isSpaceLive(space.id)) return;
  const wanted = normalized(host.urls).slice(0, MAX_SPACE_FALLBACKS);
  if (wanted.length === 0 || same(wanted, normalized(space.fallbackSignalingUrls ?? [])) || same(wanted, sent.get(space.id) ?? [])) return;
  sent.set(space.id, wanted);
  saveSpaceFallbacks(wanted);
}

subscribeLocalHost(syncHostedServers);
onSettingChange('spaces', syncHostedServers);
// No activeSpaceId trigger: it runs while the old Space's socket is still open, and the new one's welcome is a status edge below.
// Presence fires on every voice edge, so only a change of connection status is worth a check.
subscribePresence(() => {
  const { status } = readPresence();
  if (status === lastStatus) return;
  lastStatus = status;
  // A send made on a socket that has since dropped never reached the server, so it is owed again.
  if (status !== 'connected') sent.clear();
  syncHostedServers();
});
syncHostedServers();
