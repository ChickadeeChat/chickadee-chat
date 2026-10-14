import { useEffect, useSyncExternalStore } from 'react';
import { samePresenceList } from '../lib/presence';
import type { SetMirror } from '../lib/localPeer';
import { onSettingChange, readSetting } from '../lib/settings';
import {
  keepWatchable,
  readVideoSubscriptions,
  subscribeVideoSubscriptions,
} from '../lib/videoSubscriptions';
import { usePresence } from './usePresence';

/** The userIds whose video/screen we've joined, for render. */
export function useVideoSubscriptions(): readonly string[] {
  return useSyncExternalStore(subscribeVideoSubscriptions, readVideoSubscriptions);
}

/** Whether we've joined this one user's video; re-renders only when that flips. */
export function useWatching(userId: string): boolean {
  return useSyncExternalStore(subscribeVideoSubscriptions, () => readVideoSubscriptions().includes(userId));
}

/** Tells the room our video opt-in state and drops subscriptions to peers with nothing left to watch. */
export function useVideoOptIn(setMirror: SetMirror): void {
  // wantsVideo is false while docked, so senders pause our subscribed video but keep its audio.
  useEffect(() => {
    const announce = (): void =>
      setMirror('sink-state', { subscriptions: [...readVideoSubscriptions()], wantsVideo: !readSetting('compactMode') });
    announce();
    const unsubscribe = subscribeVideoSubscriptions(announce);
    const unwatch = onSettingChange('compactMode', announce);
    return () => {
      unsubscribe();
      unwatch();
    };
  }, [setMirror]);

  // So `subscribed` flips false and Watch reappears when they share again, and the sender's track is released.
  const watchable = usePresence(
    (s) => s.peers.filter((p) => p.screenStreamId || p.cameraOn).map((p) => p.userId),
    samePresenceList,
  );
  useEffect(() => keepWatchable(watchable), [watchable]);
}
