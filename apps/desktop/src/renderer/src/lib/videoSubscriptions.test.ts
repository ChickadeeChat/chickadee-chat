// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// currentRoom reads the settings store, which reads window.chickadee at module load.
let room: typeof import('./currentRoom');
let settings: typeof import('./settings');
let subs: typeof import('./videoSubscriptions');

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  room = await import('./currentRoom');
  settings = await import('./settings');
  subs = await import('./videoSubscriptions');
});

beforeEach(() => {
  settings.writeSettings({ spaces: [{ id: 's', name: 'S', rooms: ['general', 'lounge'].map((id) => ({ id, label: id, icon: 'i' })) }], activeSpaceId: 's' });
  room.resetCurrentRoom();
  subs.keepWatchable([]);
});

describe('video subscriptions', () => {
  it('joins a userId once and leaves it', () => {
    subs.joinVideo('a');
    subs.joinVideo('a');
    subs.joinVideo('b');
    expect(subs.readVideoSubscriptions()).toEqual(['a', 'b']);

    subs.leaveVideo('a');
    expect(subs.readVideoSubscriptions()).toEqual(['b']);
  });

  it('toggles one userId between watching and not', () => {
    subs.toggleWatch('a');
    expect(subs.readVideoSubscriptions()).toEqual(['a']);
    subs.toggleWatch('a');
    expect(subs.readVideoSubscriptions()).toEqual([]);
  });

  it('calls a peer watchable while its camera is on or it shares a screen', () => {
    expect(subs.isWatchable({ cameraOn: false, screenStreamId: null })).toBe(false);
    expect(subs.isWatchable({ cameraOn: true, screenStreamId: null })).toBe(true);
    expect(subs.isWatchable({ cameraOn: false, screenStreamId: 'stream-1' })).toBe(true);
  });

  it('keeps the same list, and tells nobody, when nothing drops', () => {
    subs.joinVideo('a');
    const before = subs.readVideoSubscriptions();
    const listener = vi.fn();
    subs.subscribeVideoSubscriptions(listener);

    subs.keepWatchable(['a', 'z']);
    expect(subs.readVideoSubscriptions()).toBe(before);
    expect(listener).not.toHaveBeenCalled();

    subs.keepWatchable(['z']);
    expect(subs.readVideoSubscriptions()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('empties as the current room moves, notifying once', () => {
    room.joinRoom('general');
    subs.joinVideo('a');
    const listener = vi.fn();
    subs.subscribeVideoSubscriptions(listener);

    room.joinRoom('lounge');
    expect(subs.readVideoSubscriptions()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);

    subs.joinVideo('a');
    room.leaveRoom();
    expect(subs.readVideoSubscriptions()).toEqual([]);
  });
});
