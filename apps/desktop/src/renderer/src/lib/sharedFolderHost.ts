import { createModuleStore } from './moduleStore';
import { shareHost } from './sharedFolderPolicy';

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
const host = createModuleStore(OFF);

export const readShareHost = host.read;

export const subscribeShareHost = host.subscribe;

export const writeShareHost = host.write;

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetShareHost(): void {
  writeShareHost(OFF);
}
