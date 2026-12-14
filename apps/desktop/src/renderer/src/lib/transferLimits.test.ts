// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The store reads window.chickadee at module load, so the bridge is stubbed
// before the dynamic imports.
let limits: typeof import('./transferLimits');
let writeSetting: typeof import('./settings').writeSetting;
let room: typeof import('./currentRoom');

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ writeSetting } = await import('./settings'));
  room = await import('./currentRoom');
  limits = await import('./transferLimits');
});

beforeEach(() => {
  room.resetCurrentRoom();
  writeSetting('spaces', [{ id: 's', name: 'S', rooms: ['general', 'lounge'].map((id) => ({ id, label: id, icon: 'i' })) }]);
  writeSetting('activeSpaceId', 's');
  writeSetting('transferLimitScope', 'room');
  writeSetting('downloadLimitMbps', 25);
  writeSetting('uploadLimitMbps', 5);
});

describe('downloadLimit', () => {
  it('binds only while in a room by default', () => {
    expect(limits.downloadLimit.current()).toBeNull();
    room.joinRoom('general');
    expect(limits.downloadLimit.current()).toBe(3_125_000);
    writeSetting('transferLimitScope', 'always');
    room.leaveRoom();
    expect(limits.downloadLimit.current()).toBe(3_125_000);
  });

  it('tells its listeners when the limit changes, and only then', () => {
    const listener = vi.fn();
    const unsubscribe = limits.downloadLimit.subscribe(listener);
    room.joinRoom('general');
    room.joinRoom('lounge');
    writeSetting('downloadLimitMbps', 10);
    writeSetting('transferLimitScope', 'always');
    expect(listener).toHaveBeenCalledTimes(2);

    room.leaveRoom();
    writeSetting('uploadLimitMbps', 50);
    writeSetting('sfxVolume', 0.5);
    expect(listener).toHaveBeenCalledTimes(2);

    writeSetting('transferLimitScope', 'room');
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
    writeSetting('transferLimitScope', 'always');
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('throttleUpload', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const settledAfter = async (bytes: number): Promise<boolean> => {
    let settled = false;
    void limits.throttleUpload(bytes).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    return settled;
  };

  it('holds uploads to the cap only while in a room by default', async () => {
    // 5 Mbps is 625 KB/s: a full second's worth goes straight out outside a room.
    expect(await settledAfter(625_000)).toBe(true);
    room.joinRoom('general');
    expect(await settledAfter(625_000)).toBe(false);
  });

  it('reads the download limit as nothing to do with uploads', async () => {
    writeSetting('uploadLimitMbps', 0);
    writeSetting('transferLimitScope', 'always');
    writeSetting('downloadLimitMbps', 5);
    expect(await settledAfter(10_000_000)).toBe(true);
  });
});
