// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Peer, ServerMessage } from '@chickadee/shared';
import { resetPresence, writePresence } from '../lib/presence';
import { readSetting, writeSetting } from '../lib/settings';
import { applyPresenceUpdate } from './presenceReducer';
import { usePeerVolumes } from './usePeerVolumes';

const peer = (id: string): Peer => ({ id, userId: `user-${id}`, speaking: false }) as Peer;

beforeEach(() => {
  writeSetting('peerVolumes', {});
  resetPresence();
  writePresence((s) => ({ ...s, peers: [peer('a'), peer('b')] }));
});

describe('usePeerVolumes', () => {
  // The tiles and the sidebar rows are memoized on these.
  it('keeps its callbacks and the muted set across a speaking edge', () => {
    const { result } = renderHook(() => usePeerVolumes());
    const before = result.current;

    act(() =>
      writePresence((s) =>
        applyPresenceUpdate(s, { type: 'speaking-state', from: 'a', speaking: true } as ServerMessage),
      ),
    );

    expect(result.current.togglePeerMuteByUserId).toBe(before.togglePeerMuteByUserId);
    expect(result.current.mutedUserIds).toBe(before.mutedUserIds);
  });

  it('mutes by userId through the session id on the live roster', () => {
    const { result } = renderHook(() => usePeerVolumes());
    act(() => result.current.togglePeerMuteByUserId('user-b'));
    expect(result.current.volumes).toEqual({ b: 0 });
    expect([...result.current.mutedUserIds]).toEqual(['user-b']);
  });

  it('mutes someone outside the room by persisting 0, then restores the prior level', () => {
    writeSetting('peerVolumes', { 'user-z': 1.5 });
    const cue = vi.fn();
    const { result } = renderHook(() => usePeerVolumes(cue));
    act(() => result.current.togglePeerMuteByUserId('user-z'));
    expect(readSetting('peerVolumes')['user-z']).toBe(0);
    expect(result.current.mutedUserIds.has('user-z')).toBe(true);
    expect(cue).toHaveBeenCalledTimes(1);

    act(() => result.current.togglePeerMuteByUserId('user-z'));
    expect(readSetting('peerVolumes')['user-z']).toBe(1.5);
    expect(result.current.mutedUserIds.has('user-z')).toBe(false);
    expect(cue).toHaveBeenCalledTimes(2);
  });

  it('hydrates a saved 0 for a member who left and returns', () => {
    const { result } = renderHook(() => usePeerVolumes());
    act(() => result.current.togglePeerMuteByUserId('user-b'));
    expect(result.current.volumes).toEqual({ b: 0 });

    act(() => writePresence((s) => ({ ...s, peers: [peer('a')] })));
    act(() => result.current.togglePeerMuteByUserId('user-b'));
    expect(readSetting('peerVolumes')['user-b']).toBe(1);

    act(() => result.current.togglePeerMuteByUserId('user-b'));
    expect(readSetting('peerVolumes')['user-b']).toBe(0);
    act(() => writePresence((s) => ({ ...s, peers: [peer('a'), peer('b')] })));
    expect(result.current.volumes.b).toBe(0);
  });
});
