import type { Peer } from '@chickadee/shared';
import { subscribeCurrentRoom } from './currentRoom';
import { playCue } from './sfx';

/** The userIds whose video/screen we've joined ("Watch"): session-only and room-scoped. */
let subscriptions: readonly string[] = [];
const listeners = new Set<() => void>();

export function readVideoSubscriptions(): readonly string[] {
  return subscriptions;
}

export function subscribeVideoSubscriptions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write(next: readonly string[]): void {
  if (next.length === subscriptions.length && next.every((uid, i) => uid === subscriptions[i])) return;
  subscriptions = next;
  for (const listener of listeners) listener();
}

// Only presses come through join/leave, so only they cue; room moves and keepWatchable write silently.
export function joinVideo(uid: string): void {
  if (subscriptions.includes(uid)) return;
  write([...subscriptions, uid]);
  playCue('watch-start');
}

export function leaveVideo(uid: string): void {
  if (!subscriptions.includes(uid)) return;
  write(subscriptions.filter((u) => u !== uid));
  playCue('watch-stop');
}

export function toggleWatch(uid: string): void {
  if (subscriptions.includes(uid)) leaveVideo(uid);
  else joinVideo(uid);
}

/** Whether a peer has anything to watch: a camera on or a screen shared. */
export function isWatchable(peer: Pick<Peer, 'cameraOn' | 'screenStreamId'>): boolean {
  return peer.cameraOn || !!peer.screenStreamId;
}

/** Drops every subscription whose userId is not in `uids`. */
export function keepWatchable(uids: readonly string[]): void {
  write(subscriptions.filter((uid) => uids.includes(uid)));
}

// Registered at import, so it runs before useSignaling's listener sends join-room.
subscribeCurrentRoom(() => write([]));
