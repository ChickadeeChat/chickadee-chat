import { MAX_SPACE_FALLBACKS, ledgerGrants, normalizeEndpoint } from '@chickadee/shared';
import { readLocalHost, subscribeLocalHost } from './localHost';
import { readPresence, subscribePresence } from './presence';
import { onSettingChange, readSetting, store } from './settings';
import { readActiveSpace } from './spaceRecord';
import { isSpaceLive, saveSpaceFallbacks } from './spaces';

/**
 * The host's addresses can change daily and every member's socket drops at that moment, and the new address cannot be
 * sent through the old one, so this PC keeps its addresses where members can find them. This is the legacy path for a
 * hosted Space whose ledger does not grant this PC yet: the live owner saves every address this PC has as the Space's
 * backup list. Once the ledger grants this PC, main signs and publishes the addresses itself (main/localSignaling.ts).
 */

const sent = new Map<string, string[]>();
let lastStatus = readPresence().status;

const normalized = (urls: readonly string[]): string[] => urls.flatMap((url) => normalizeEndpoint(url) ?? []);
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((url, i) => url === b[i]);

export function syncHostedServers(): void {
  const host = readLocalHost();
  if (!host.running) return;
  const me = store.getUserId();
  const fp = readSetting('hostTls').fp;
  const { space, isOwner } = readActiveSpace();
  if (!space?.hosted || !isOwner || ledgerGrants(space.ledger, me, fp) || !isSpaceLive(space.id)) return;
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
