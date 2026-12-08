import { MAX_DISPLAY_NAME_LEN, clampName } from './sanitize';
import { sanitizeSignalingEndpoints } from './spaceSanitize';
import { MAX_SIGNALING_URL_LEN, isLoopbackEndpoint, isPrivateNetworkEndpoint, normalizeEndpoint } from './signalingEndpoints';

/** A public server a new Space can be pinned to, with the backups that become that Space's own list. */
export interface CommunityServer {
  name: string;
  url: string;
  backups: string[];
}

export const MAX_COMMUNITY_SERVERS = 20;

/** A loopback or LAN address names a different machine for every reader of a public list. */
const isPublicWss = (url: string | null): url is string => !!url?.startsWith('wss://') && !isLoopbackEndpoint(url) && !isPrivateNetworkEndpoint(url);

/** The fetched `{ servers: [...] }`; a bad entry is skipped and the rest kept, since the list takes entries from anyone's pull request. */
export function parseCommunityList(raw: unknown): CommunityServer[] {
  const servers = (raw as { servers?: unknown } | null)?.servers;
  if (!Array.isArray(servers)) return [];
  const out: CommunityServer[] = [];
  for (const entry of servers) {
    if (out.length >= MAX_COMMUNITY_SERVERS) break;
    const e = (entry ?? {}) as { name?: unknown; url?: unknown; backups?: unknown };
    const name = clampName(e.name, MAX_DISPLAY_NAME_LEN);
    const url = typeof e.url === 'string' && e.url.length <= MAX_SIGNALING_URL_LEN ? normalizeEndpoint(e.url) : null;
    if (!name || !isPublicWss(url) || out.some((s) => s.url === url)) continue;
    out.push({ name, url, backups: sanitizeSignalingEndpoints(e.backups).filter((b) => isPublicWss(b) && b !== url) });
  }
  return out;
}
