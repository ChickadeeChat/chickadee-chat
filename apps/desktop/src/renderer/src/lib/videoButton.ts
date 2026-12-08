import type { PersistedSettings } from '@chickadee/shared';
import { readLocalCapture, stopScreenShare, subscribeLocalCapture } from './localCapture';
import { readCurrentRoom } from './currentRoom';
import { openModal } from './modals';
import { writeSetting } from './settings';

export type VideoSource = PersistedSettings['defaultVideoAction'];
export interface VideoHalf {
  source: VideoSource;
  live: boolean;
}

/** A half per live source plus the tab's source, in the tabs' order: a live source always has its stop on the bar. */
export function videoHalves(live: Record<VideoSource, boolean>, tab: VideoSource): VideoHalf[] {
  return (['screen', 'camera'] as const).filter((s) => live[s] || s === tab).map((source) => ({ source, live: live[source] }));
}

export function toggleScreenShare(): void {
  if (readLocalCapture().screen) stopScreenShare();
  else if (readCurrentRoom() !== null) openModal({ kind: 'screenPicker' });
}

// One of two live sources stopping by any path (a half, a key, a take-over) picks the one still live; only that step moves the tab.
let wasPaired = false;
subscribeLocalCapture(() => {
  const { camera, screen } = readLocalCapture();
  const paired = camera != null && screen != null;
  if (wasPaired && (camera != null) !== (screen != null)) writeSetting('defaultVideoAction', camera != null ? 'camera' : 'screen');
  wasPaired = paired;
});
