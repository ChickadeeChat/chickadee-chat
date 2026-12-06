// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { joinRoom, resetCurrentRoom } from '../lib/currentRoom';
import { resetPresence, writePresence } from '../lib/presence';
import { resetRemoteMedia, setCarriedPeers } from '../lib/remoteMedia';
import { writeSettings } from '../lib/settings';
import { REHOME_GRACE_MS } from '../webrtc/meshLogic';
import { useRelock } from './useRelock';

const lockRoom = vi.hoisted(() => vi.fn());
vi.mock('../lib/rooms', () => ({ lockRoom }));

const FRESH = { type: 'welcome', selfId: 's2', peers: [], rooms: [], ownerId: null } as unknown as ServerMessage;
const CARRIED = [{ id: 'a' }] as unknown as SeenPeer[];

let listeners: Set<(msg: ServerMessage) => void>;
const subscribe = (fn: (msg: ServerMessage) => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
/** What the hook sees: the welcome first, then presence takes it, with the rooms the new server holds locked. */
const welcome = (lockedRooms: string[] = []): void =>
  act(() => {
    for (const fn of listeners) fn(FRESH);
    writePresence((s) => ({ ...s, status: 'connected', lockedRooms }));
  });

beforeEach(() => {
  vi.useFakeTimers();
  lockRoom.mockClear();
  listeners = new Set();
  resetPresence();
  resetCurrentRoom();
  resetRemoteMedia();
  writeSettings({ spaces: [{ id: 's', name: 'S', rooms: [{ id: 'general', label: 'general', icon: 'i' }] }], activeSpaceId: 's' });
  joinRoom('general');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const lost = (lockedRooms: string[]): void => writePresence((s) => ({ ...s, status: 'reconnecting', lockedRooms }));

describe('useRelock', () => {
  it('locks the room again once nobody is carried', () => {
    lost(['general']);
    setCarriedPeers(() => CARRIED);
    renderHook(() => useRelock(subscribe));
    welcome();
    expect(lockRoom).not.toHaveBeenCalled();

    act(() => setCarriedPeers(() => []));
    expect(lockRoom).toHaveBeenCalledExactlyOnceWith('general', true);
  });

  it('locks it once the grace has passed with someone still carried', () => {
    lost(['general']);
    setCarriedPeers(() => CARRIED);
    renderHook(() => useRelock(subscribe));
    welcome();
    act(() => void vi.advanceTimersByTime(REHOME_GRACE_MS));
    expect(lockRoom).toHaveBeenCalledExactlyOnceWith('general', true);
  });

  it('locks at once when nobody was carried', () => {
    lost(['general']);
    renderHook(() => useRelock(subscribe));
    welcome();
    expect(lockRoom).toHaveBeenCalledOnce();
  });

  it('leaves a room that was not locked before, or that the new server already holds locked', () => {
    lost([]);
    renderHook(() => useRelock(subscribe));
    welcome();
    expect(lockRoom).not.toHaveBeenCalled();

    lost(['general']);
    welcome(['general']);
    expect(lockRoom).not.toHaveBeenCalled();
  });

  it('ignores a welcome that follows a deliberate join', () => {
    writePresence((s) => ({ ...s, status: 'connecting', lockedRooms: ['general'] }));
    renderHook(() => useRelock(subscribe));
    welcome();
    expect(lockRoom).not.toHaveBeenCalled();
  });
});
