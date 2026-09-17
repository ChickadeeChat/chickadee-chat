import { uploadBytesPerSec } from './filePolicy';
import { readSetting } from './settings';
import { createTokenBucket } from './tokenBucket';

let inRoom = false;
const bucket = createTokenBucket();

/** App keeps this current: by default the cap binds only while uploads compete with a call. */
export function setUploadInRoom(value: boolean): void {
  inRoom = value;
}

/** Every upload link awaits this per chunk, so the cap is one budget however many uploads run. */
export function throttleUpload(bytes: number): Promise<void> {
  const rate = uploadBytesPerSec(readSetting('uploadLimitMbps'), readSetting('uploadLimitScope'), inRoom);
  const wait = bucket.take(bytes, rate, performance.now());
  return wait > 0 ? new Promise((resolve) => setTimeout(resolve, wait)) : Promise.resolve();
}
