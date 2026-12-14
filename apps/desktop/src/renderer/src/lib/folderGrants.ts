import type { PeerId, ServerMessage } from '@chickadee/shared';
import { createModuleStore } from './moduleStore';
import { readShareHost, subscribeShareHost } from './sharedFolderHost';

/**
 * The viewer's side of the shared folder: which hosts granted this client a
 * Trusted-viewers share (useSharedFolderHost sends the notices), and so whose
 * folders it may browse. Hosts re-send to whichever sessions are current, so a
 * session id is the whole key: a host that reconnects has a new one and is
 * re-granted, and a stale grant simply stops matching anyone. The host still
 * authorizes every request; a grant only decides whether a button shows.
 */
const granted = createModuleStore<ReadonlySet<PeerId>>(new Set());
let selfId = '';

export const readFolderGrants = granted.read;

export const subscribeFolderGrants = granted.subscribe;

function clearGrants(): void {
  if (granted.read().size > 0) granted.write(new Set());
}

export function applyFolderNotice(msg: Extract<ServerMessage, { type: 'shared-folder-notice' }>): void {
  const current = granted.read();
  if (current.has(msg.from) === msg.shared) return;
  const next = new Set(current);
  if (msg.shared) next.add(msg.from);
  else next.delete(msg.from);
  granted.write(next);
}

/** Every welcome passes through; only a new session invalidates what was granted to the old one. */
export function noteWelcome(id: PeerId): void {
  if (selfId === id) return;
  selfId = id;
  // Here, never in an effect on the session: a host's notice to the new session
  // can arrive before the welcome has rendered, and must not be wiped.
  clearGrants();
}

/** The host's session turned this client away, so its notice withdrawing the grant never arrived. */
export function revokeFolderGrant(host: PeerId): void {
  const current = granted.read();
  if (!current.has(host)) return;
  const next = new Set(current);
  next.delete(host);
  granted.write(next);
}

// The server drops every notice while the owner's switch is off, a host's
// withdrawal included; hosts re-send to whoever is current when it comes back on.
subscribeShareHost(() => {
  if (readShareHost().spaceOff) clearGrants();
});

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetFolderGrants(): void {
  selfId = '';
  clearGrants();
}
