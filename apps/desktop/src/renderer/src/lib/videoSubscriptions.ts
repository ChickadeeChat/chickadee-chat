import type { Peer } from '@chickadee/shared';
import { subscribeCurrentRoom } from './currentRoom';
import { createModuleStore } from './moduleStore';
import { playCue } from './sfx';

/** The userIds whose video/screen we've joined ("Watch"): session-only and room-scoped. */
const subscriptions = createModuleStore<readonly string[]>([], (a, b) => b.length === a.length && b.every((uid, i) => uid === a[i]));

export const readVideoSubscriptions = subscriptions.read;

export const subscribeVideoSubscriptions = subscriptions.subscribe;

// Only presses come through join/leave, so only they cue; room moves and keepWatchable write silently.
export function joinVideo(uid: string): void {
  const current = subscriptions.read();
  if (current.includes(uid)) return;
  subscriptions.write([...current, uid]);
  playCue('watch-start');
}

export function leaveVideo(uid: string): void {
  const current = subscriptions.read();
  if (!current.includes(uid)) return;
  subscriptions.write(current.filter((u) => u !== uid));
  playCue('watch-stop');
}

export function toggleWatch(uid: string): void {
  if (subscriptions.read().includes(uid)) leaveVideo(uid);
  else joinVideo(uid);
}

/** Whether a peer has anything to watch: a camera on or a screen shared. */
export function isWatchable(peer: Pick<Peer, 'cameraOn' | 'screenStreamId'>): boolean {
  return peer.cameraOn || !!peer.screenStreamId;
}

/** Drops every subscription whose userId is not in `uids`. */
export function keepWatchable(uids: readonly string[]): void {
  subscriptions.write(subscriptions.read().filter((uid) => uids.includes(uid)));
}

// Registered at import, so it runs before useSignaling's listener sends join-room.
subscribeCurrentRoom(() => subscriptions.write([]));
