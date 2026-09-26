// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Peer, ServerMessage } from '@chickadee/shared';
import { resetPresence, writePresence } from '../lib/presence';
import { writeSetting } from '../lib/settings';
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
});
