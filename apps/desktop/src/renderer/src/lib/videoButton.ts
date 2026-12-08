import type { PersistedSettings } from '@chickadee/shared';
import { readLocalCapture, stopScreenShare, subscribeLocalCapture } from './localCapture';
import { readCurrentRoom } from './currentRoom';
import { openModal } from './modals';
import { writeSetting } from './settings';

export type VideoSource = PersistedSettings['defaultVideoAction'];
export interface VideoHalf {
  source: VideoSource;
  live: boolean;
  dot: boolean;
}

/** The button runs the tab's source, a dot marking the other while it runs; both live split it, in the tabs' order. */
export function videoHalves(live: Record<VideoSource, boolean>, tab: VideoSource): VideoHalf[] {
  if (live.camera && live.screen) {
    return [
      { source: 'screen', live: true, dot: false },
      { source: 'camera', live: true, dot: false },
    ];
  }
  const other: VideoSource = tab === 'camera' ? 'screen' : 'camera';
  return [{ source: tab, live: live[tab], dot: live[other] }];
}

export function toggleScreenShare(): void {
  if (readLocalCapture().screen) stopScreenShare();
  else if (readCurrentRoom() !== null) openModal({ kind: 'screenPicker' });
}

// Leaving the split by any path (a half, a key, a take-over) picks the source still live; only that step moves the tab.
let wasPaired = false;
subscribeLocalCapture(() => {
  const { camera, screen } = readLocalCapture();
  const paired = camera != null && screen != null;
  if (wasPaired && (camera != null) !== (screen != null)) writeSetting('defaultVideoAction', camera != null ? 'camera' : 'screen');
  wasPaired = paired;
});
