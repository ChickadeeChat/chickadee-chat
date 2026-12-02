import { useSyncExternalStore } from 'react';
import type { PeerId, ServerMessage } from '@chickadee/shared';
import { usePresence } from '../hooks/usePresence';
import { useShareHost } from '../hooks/useSharedFolderHost';
import { store } from './settings';
import { readShareHost, subscribeShareHost } from './sharedFolderHost';
import { browsableUserIds } from './sharedFolderPolicy';

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((id) => b.has(id));

/**
 * The viewer's side of the shared folder: which hosts granted this client a
 * Trusted-viewers share (useSharedFolderHost sends the notices), and so whose
 * folders it may browse. Hosts re-send to whichever sessions are current, so a
 * session id is the whole key: a host that reconnects has a new one and is
 * re-granted, and a stale grant simply stops matching anyone. The host still
 * authorizes every request; a grant only decides whether a button shows.
 */
let granted: ReadonlySet<PeerId> = new Set();
let selfId = '';
const listeners = new Set<() => void>();

export function readFolderGrants(): ReadonlySet<PeerId> {
  return granted;
}

export function subscribeFolderGrants(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write(next: ReadonlySet<PeerId>): void {
  granted = next;
  for (const listener of listeners) listener();
}

function clearGrants(): void {
  if (granted.size > 0) write(new Set());
}

export function applyFolderNotice(msg: Extract<ServerMessage, { type: 'shared-folder-notice' }>): void {
  if (granted.has(msg.from) === msg.shared) return;
  const next = new Set(granted);
  if (msg.shared) next.add(msg.from);
  else next.delete(msg.from);
  write(next);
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
  if (!granted.has(host)) return;
  const next = new Set(granted);
  next.delete(host);
  write(next);
}

// The server drops every notice while the owner's switch is off, a host's
// withdrawal included; hosts re-send to whoever is current when it comes back on.
subscribeShareHost(() => {
  if (readShareHost().spaceOff) clearGrants();
});

/** Users whose shared folder this client may browse right now. */
export function useBrowsableUserIds(): ReadonlySet<string> {
  const held = useSyncExternalStore(subscribeFolderGrants, readFolderGrants);
  const spaceOff = useShareHost((h) => h.spaceOff);
  return usePresence((s) => browsableUserIds(s.spacePresence, store.getUserId(), held, spaceOff), sameSet);
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetFolderGrants(): void {
  selfId = '';
  clearGrants();
}
