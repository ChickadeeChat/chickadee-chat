// The renderer's half of main/servedRecords.ts: this window claims the served records as it loads and merges what main pushes.

import type { ServedSnapshot } from '../../../ipc/channels';
import { readSetting, store } from './settings';
import { patchSpace, readSpace } from './spaceRecord';
import { servedSnapshotPatch } from './spaceSync';

function receiveServed(batch: ServedSnapshot[]): void {
  const userId = store.getUserId();
  const fp = readSetting('hostTls').fp;
  for (const { spaceId, snap } of batch) {
    const space = readSpace(spaceId);
    const patch = space && servedSnapshotPatch(space, snap, userId, fp);
    if (patch) patchSpace(spaceId, patch);
  }
}

window.chickadee?.localSignaling?.onServedSnapshots(receiveServed);
// After subscribing, since pushes before then were lost; the claim makes this renderer the records' writer.
void window.chickadee?.localSignaling?.claimServedRecords().then(receiveServed);
