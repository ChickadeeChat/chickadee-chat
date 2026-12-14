// The community server list as main fetched it: main owns the fetch, this is the window's one copy.

import { useEffect, useSyncExternalStore } from 'react';
import type { CommunityServer, SpaceInfo } from '@chickadee/shared';
import { createModuleStore } from './moduleStore';
import { whereItLives, type Where } from './spaces';

// undefined: not loaded or loading; null: the fetch failed.
const list = createModuleStore<CommunityServer[] | null | undefined>(undefined);
let asking = false;

export function loadCommunityServers(): void {
  if (Array.isArray(list.read()) || asking || !window.chickadee?.communityListHost) return;
  asking = true;
  list.write(undefined);
  void window.chickadee.communityServers().then((next) => {
    asking = false;
    list.write(next);
  });
}

export function useCommunityServers(load = true): CommunityServer[] | null | undefined {
  useEffect(() => {
    if (load) loadCommunityServers();
  }, [load]);
  return useSyncExternalStore(list.subscribe, list.read);
}

/** Where a Space lives, loading the list only for a pinned Space in a build with one; undefined until the list answers. */
export function useWhereItLives(space: Pick<SpaceInfo, 'hosted' | 'customSignalingUrl'> | undefined): Where | undefined {
  const hasList = !!window.chickadee?.communityListHost;
  const servers = useCommunityServers(hasList && !!space && !space.hosted && !!space.customSignalingUrl);
  return space && whereItLives(space, hasList ? servers : []);
}

export function resetCommunityServers(): void {
  asking = false;
  list.write(undefined);
}
