import { useEffect, useSyncExternalStore } from 'react';
import { samePresenceList } from '../lib/presence';
import type { SetMirror } from '../lib/localPeer';
import { onSettingChange, readSetting } from '../lib/settings';
import {
  isWatchable,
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

/** A hide shorter than this keeps video flowing, so an alt-tab or a quick minimize costs no keyframe. */
export const HIDE_GRACE_MS = 3000;

/**
 * Tells the room our video opt-in state and drops subscriptions to peers with nothing left to watch. `only`, while
 * set, is the one user whose video is on screen (fill screen's stage holder), so the rest stop sending us theirs.
 * A visible stage window wants video whatever the main window does.
 */
export function useVideoOptIn(setMirror: SetMirror, windowVisible: boolean, only: string | null = null, stageWindowVisible = false): void {
  // wantsVideo is false while docked or minimized, so senders pause our subscribed video but keep its audio.
  useEffect(() => {
    let shown = true;
    const announce = (): void =>
      setMirror('sink-state', {
        subscriptions: readVideoSubscriptions().filter((userId) => only === null || userId === only),
        wantsVideo: stageWindowVisible || (shown && !readSetting('compactMode')),
      });
    announce();
    const hide = windowVisible ? undefined : setTimeout(() => {
      shown = false;
      announce();
    }, HIDE_GRACE_MS);
    const unsubscribe = subscribeVideoSubscriptions(announce);
    const unwatch = onSettingChange('compactMode', announce);
    return () => {
      clearTimeout(hide);
      unsubscribe();
      unwatch();
    };
  }, [setMirror, windowVisible, only, stageWindowVisible]);

  // So `subscribed` flips false and Watch reappears when they share again, and the sender's track is released.
  const watchable = usePresence(
    (s) => s.peers.filter(isWatchable).map((p) => p.userId),
    samePresenceList,
  );
  useEffect(() => keepWatchable(watchable), [watchable]);
}
