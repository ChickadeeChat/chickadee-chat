import type { RateLimitSource } from '../webrtc/fileTransferLink';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';
import { limitBytesPerSec, type LimitDirection } from './filePolicy';
import { readSetting, subscribeSetting } from './settings';
import { createPacer } from './tokenBucket';

let inRoom = readCurrentRoom() !== null;
const downloadListeners = new Set<() => void>();

function current(direction: LimitDirection): number | null {
  const mbps = readSetting(direction === 'upload' ? 'uploadLimitMbps' : 'downloadLimitMbps');
  return limitBytesPerSec(direction, mbps, readSetting('transferLimitScope'), readCurrentRoom() !== null);
}

function downloadLimitChanged(): void {
  for (const listener of downloadListeners) listener();
}

subscribeSetting('downloadLimitMbps', downloadLimitChanged);
subscribeSetting('transferLimitScope', downloadLimitChanged);

// By default both limits bind only while transfers compete with a call, so a download's limit changes when the room is entered or left.
subscribeCurrentRoom(() => {
  const now = readCurrentRoom() !== null;
  if (now === inRoom) return;
  inRoom = now;
  downloadLimitChanged();
});

/** Every upload link awaits this per chunk, so the cap is one budget however many uploads run. */
export const throttleUpload = createPacer(() => current('upload'));

/**
 * The downloader's own limit, which only a sender can enforce: a receive link
 * sends it when its channel opens and again whenever it changes.
 */
export const downloadLimit: RateLimitSource = {
  current: () => current('download'),
  subscribe(listener) {
    downloadListeners.add(listener);
    return () => {
      downloadListeners.delete(listener);
    };
  },
};
