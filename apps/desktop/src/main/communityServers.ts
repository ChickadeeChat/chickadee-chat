import { net } from 'electron';
import { parseCommunityList, type CommunityServer } from '@chickadee/shared';
import { communityListUrl } from './config';
import { handleInvoke } from './ipcHandle';

const FETCH_TIMEOUT_MS = 10_000;

/** Fetched once per run; a failure is dropped, so the picker's Retry asks again. */
let list: Promise<CommunityServer[] | null> | null = null;

async function fetchList(): Promise<CommunityServer[] | null> {
  try {
    const res = await net.fetch(communityListUrl(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseCommunityList(await res.json());
  } catch (err) {
    console.warn(`[community] list fetch failed: ${(err as Error).message}`);
    return null;
  }
}

export function configureCommunityServers(): void {
  handleInvoke('chickadee:community-servers', async () => {
    list ??= fetchList();
    const servers = await list;
    if (!servers) list = null;
    return servers;
  });
}
