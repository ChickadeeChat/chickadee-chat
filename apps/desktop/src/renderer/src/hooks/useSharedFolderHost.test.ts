// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from '../lib/peerBoxes';
import { resetPresence, writePresence } from '../lib/presence';
import { readShareHost, resetShareHost } from '../lib/sharedFolderHost';
import { shareLabel } from '../lib/sharedFolderPolicy';
import { store, writeSettings } from '../lib/settings';
import { useShareHost, useSharedFolderHost } from './useSharedFolderHost';

const folder = vi.hoisted(() => ({ status: { state: 'ready' } as { state: string } | null }));
vi.mock('./useSharedFolderStatus', () => ({ useSharedFolderStatus: () => folder.status }));

const member = (id: string, userId: string): SeenSpacePresence => ({ peer: { id, userId, displayName: userId } as SeenPeer, roomId: null }) as SeenSpacePresence;

beforeEach(() => {
  folder.status = { state: 'ready' };
  resetShareHost();
  resetPresence();
  writePresence((s) => ({
    ...s,
    status: 'connected',
    selfId: 'self-1',
    spacePresence: [member('s1', 'u1'), member('s2', 'u2'), member('self-1', store.getUserId())],
  }));
  writeSettings({
    sharedFolderEnabled: true,
    activeSpaceId: 'space-1',
    spaces: [{ id: 'space-1', name: 'Den', signalingUrl: 'ws://x' }] as never,
    sharedFolderSpaces: { 'space-1': 'everyone' },
    trustedFolderViewers: [{ userId: 'u1', displayName: 'u1' }],
  });
});
afterEach(cleanup);

function mount() {
  const sent: ClientMessage[] = [];
  const mirror = vi.fn();
  renderHook(() => useSharedFolderHost({ setMirror: mirror, send: (m) => sent.push(m) }));
  const notices = () => sent.filter((m) => m.type === 'shared-folder-notice');
  const shared = () => mirror.mock.calls.filter(([key]) => key === 'shared-folder-state').at(-1)?.[1];
  return { notices, shared };
}

describe('useSharedFolderHost', () => {
  it('rides presence in Everyone mode, and leaves it when the owner switches folders off', () => {
    const { notices, shared } = mount();
    expect(shared()).toEqual({ shared: true });
    expect(readShareHost().audience).toBe('everyone');
    expect(notices()).toEqual([]);

    act(() => writeSettings({ spaces: [{ id: 'space-1', name: 'Den', signalingUrl: 'ws://x', sharedFoldersOff: true }] as never }));
    expect(shared()).toEqual({ shared: false });
    expect(readShareHost().audience).toBeUndefined();
  });

  it("follows the Space record's switch while disconnected", () => {
    act(() => writePresence((s) => ({ ...s, status: 'reconnecting' })));
    writeSettings({ spaces: [{ id: 'space-1', name: 'Den', signalingUrl: 'ws://x', sharedFoldersOff: true }] as never });
    mount();
    expect(readShareHost().spaceOff).toBe(true);
  });

  it('tells only the online Trusted Folder Viewers, takes it back, and tells them again on a new session', () => {
    writeSettings({ sharedFolderSpaces: { 'space-1': 'trusted' } });
    const { notices, shared } = mount();
    expect(shared()).toEqual({ shared: false });
    expect(notices()).toEqual([{ type: 'shared-folder-notice', to: 's1', shared: true }]);

    act(() => writeSettings({ trustedFolderViewers: [] }));
    expect(notices().at(-1)).toEqual({ type: 'shared-folder-notice', to: 's1', shared: false });

    act(() => writeSettings({ trustedFolderViewers: [{ userId: 'u1', displayName: 'u1' }] }));
    act(() => writePresence((s) => ({ ...s, selfId: 'self-2' })));
    expect(notices().filter((n) => n.to === 's1' && n.shared)).toHaveLength(3);
  });

  it('sends no notice while not connected or not ready', () => {
    writeSettings({ sharedFolderSpaces: { 'space-1': 'trusted' } });
    folder.status = { state: 'error' };
    const { notices } = mount();
    expect(notices()).toEqual([]);
  });

  it('shows a leaf what it shares', () => {
    mount();
    const label = renderHook(() => useShareHost(shareLabel));
    expect(label.result.current).toBe('Sharing your folder with everyone in Den');
    act(() => writeSettings({ sharedFolderSpaces: { 'space-1': 'trusted' } }));
    expect(label.result.current).toBe('Sharing your folder with 1 Trusted Folder Viewer');
  });
});
