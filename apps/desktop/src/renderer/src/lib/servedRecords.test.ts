// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { describe, expect, it, vi } from 'vitest';
import type { SpaceInfo } from '@chickadee/shared';
import type { ServedSnapshot } from '../../../ipc/channels';

const ME = 'm'.repeat(43);
const FP = 'F'.repeat(43);
const HOME = 'wss://home.example';
const record: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], ownerId: ME, hosted: true };
const served: ServedSnapshot = { spaceId: 'space-1', snap: { id: 'space-1', ownerId: ME, fallbackUrls: [HOME], rooms: [{ id: 'general', box: 'box-a' }] } };
// The wire carries no labels or icons, so the record fills its own defaults.
const PATCHED = { rooms: [expect.objectContaining({ id: 'general', box: 'box-a' })], fallbackSignalingUrls: [HOME] };

let calls: string[];
let push: (batch: ServedSnapshot[]) => void;

// The module acts at import, so each test stubs the bridge and then loads it fresh.
async function load(claim: ServedSnapshot[]): Promise<typeof import('./spaceRecord').readSpace> {
  calls = [];
  window.chickadee = {
    settings: { userId: ME, spaces: [record], hostTls: { cert: '', key: '', fp: FP } },
    saveSettings: vi.fn(),
    localSignaling: {
      onServedSnapshots: (listener: typeof push) => {
        calls.push('subscribe');
        push = listener;
        return () => {};
      },
      claimServedRecords: async () => {
        calls.push('claim');
        return claim;
      },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  vi.resetModules();
  await import('./servedRecords');
  return (await import('./spaceRecord')).readSpace;
}

describe('servedRecords', () => {
  it("patches the served Space's record with the claim's answer", async () => {
    const readSpace = await load([served]);
    await vi.waitFor(() => expect(readSpace('space-1')).toMatchObject(PATCHED));
  });

  it('patches it the same way with a batch pushed later', async () => {
    const readSpace = await load([]);
    await Promise.resolve();
    expect(readSpace('space-1')?.rooms).toEqual([]);
    push([served]);
    expect(readSpace('space-1')).toMatchObject(PATCHED);
  });

  it('subscribes before it claims', async () => {
    await load([]);
    expect(calls).toEqual(['subscribe', 'claim']);
  });
});
