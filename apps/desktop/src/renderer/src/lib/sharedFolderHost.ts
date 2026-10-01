import { shareHost, type ShareHost } from './sharedFolderPolicy';

const OFF = shareHost({
  enabled: false,
  ready: false,
  spaceId: null,
  spaceName: undefined,
  spaceOff: false,
  spaces: {},
  viewers: [],
});

/**
 * This client's share as every consumer sees it: the mirror, the notices, each
 * serve's authorization, the sidebar label and Settings. useSharedFolderHost is
 * the only writer, so no consumer assembles the audience on its own.
 */
let host = OFF;
const listeners = new Set<() => void>();

export function readShareHost(): ShareHost {
  return host;
}

export function subscribeShareHost(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function writeShareHost(next: ShareHost): void {
  if (next === host) return;
  host = next;
  for (const listener of listeners) listener();
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetShareHost(): void {
  writeShareHost(OFF);
}
