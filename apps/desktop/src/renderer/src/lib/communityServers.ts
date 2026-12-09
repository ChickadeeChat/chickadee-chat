// The community server list as main fetched it: main owns the fetch, this is the window's one copy.

import { useEffect, useSyncExternalStore } from 'react';
import type { CommunityServer, SpaceInfo } from '@chickadee/shared';
import { whereItLives, type Where } from './spaces';

// undefined: not loaded or loading; null: the fetch failed.
let list: CommunityServer[] | null | undefined;
let asking = false;
const listeners = new Set<() => void>();

const set = (next: CommunityServer[] | null | undefined): void => {
  list = next;
  for (const listener of listeners) listener();
};

export function loadCommunityServers(): void {
  if (Array.isArray(list) || asking || !window.chickadee?.communityListHost) return;
  asking = true;
  set(undefined);
  void window.chickadee.communityServers().then((next) => {
    asking = false;
    set(next);
  });
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useCommunityServers(load = true): CommunityServer[] | null | undefined {
  useEffect(() => {
    if (load) loadCommunityServers();
  }, [load]);
  return useSyncExternalStore(subscribe, () => list);
}

/** Where a Space lives, loading the list only for a pinned Space in a build with one; undefined until the list answers. */
export function useWhereItLives(space: Pick<SpaceInfo, 'hosted' | 'customSignalingUrl'> | undefined): Where | undefined {
  const hasList = !!window.chickadee?.communityListHost;
  const servers = useCommunityServers(hasList && !!space && !space.hosted && !!space.customSignalingUrl);
  return space && whereItLives(space, hasList ? servers : []);
}

export function resetCommunityServers(): void {
  asking = false;
  set(undefined);
}
