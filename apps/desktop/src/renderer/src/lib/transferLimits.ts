import type { RateLimitSource } from '../webrtc/fileTransferLink';
import { limitBytesPerSec, type LimitDirection } from './filePolicy';
import { readSetting, subscribeSetting } from './settings';
import { createPacer } from './tokenBucket';

let inRoom = false;
const downloadListeners = new Set<() => void>();

function current(direction: LimitDirection): number | null {
  const mbps = readSetting(direction === 'upload' ? 'uploadLimitMbps' : 'downloadLimitMbps');
  return limitBytesPerSec(direction, mbps, readSetting('transferLimitScope'), inRoom);
}

function downloadLimitChanged(): void {
  for (const listener of downloadListeners) listener();
}

subscribeSetting('downloadLimitMbps', downloadLimitChanged);
subscribeSetting('transferLimitScope', downloadLimitChanged);

/** App keeps this current: by default both limits bind only while transfers compete with a call. */
export function setTransferInRoom(value: boolean): void {
  if (inRoom === value) return;
  inRoom = value;
  downloadLimitChanged();
}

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
