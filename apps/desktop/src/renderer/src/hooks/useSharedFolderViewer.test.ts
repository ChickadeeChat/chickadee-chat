// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Peer, ServerMessage, SpacePresence } from '@chickadee/shared';
import { resetPresence, statusKey, writePresence } from '../lib/presence';
import { resetShareHost, writeShareHost } from '../lib/sharedFolderHost';
import { shareHost } from '../lib/sharedFolderPolicy';
import { store } from '../lib/settings';
import { useSharedFolderViewer } from './useSharedFolderViewer';

type Notice = Extract<ServerMessage, { type: 'shared-folder-notice' }>;

const member = (id: string, userId: string, extra: Partial<Peer> = {}, leftAt?: number): SpacePresence =>
  ({ peer: { id, userId, displayName: userId, statusBox: `box-${userId}`, ...extra } as Peer, roomId: null, ...(leftAt ? { leftAt } : {}) }) as SpacePresence;

beforeEach(() => {
  resetShareHost();
  resetPresence();
  writePresence((s) => ({
    ...s,
    spacePresence: [member('h1', 'host-1'), member('h2', 'host-2', { sharedFolder: true }), member('me-s', store.getUserId(), { sharedFolder: true })],
    statuses: new Map(['host-1', 'host-2', store.getUserId()].map((u) => [statusKey({ userId: u, statusBox: `box-${u}` }), { status: 'online', customStatus: null }])),
  }));
});
afterEach(cleanup);

function mount() {
  const hook = renderHook(() => useSharedFolderViewer());
  const notice = (from: string, shared: boolean) =>
    act(() => hook.result.current.handleNotice({ type: 'shared-folder-notice', from, shared } as Notice));
  const browsable = () => [...hook.result.current.browsable].sort();
  return { hook, notice, browsable };
}

describe('useSharedFolderViewer', () => {
  it('browses an Everyone-mode sharer and a host that granted it, never itself', () => {
    const { notice, browsable } = mount();
    expect(browsable()).toEqual(['host-2']);
    notice('h1', true);
    expect(browsable()).toEqual(['host-1', 'host-2']);
    notice('h1', false);
    expect(browsable()).toEqual(['host-2']);
  });

  it('forgets every grant on a new session, but not on a repeat welcome', () => {
    const { hook, notice, browsable } = mount();
    act(() => hook.result.current.handleWelcome('me-s'));
    notice('h1', true);
    act(() => hook.result.current.handleWelcome('me-s'));
    expect(browsable()).toContain('host-1');
    act(() => hook.result.current.handleWelcome('me-s2'));
    expect(browsable()).not.toContain('host-1');
  });

  it("drops a host whose session left, even with its grant still held", () => {
    const { notice, browsable } = mount();
    notice('h1', true);
    act(() => writePresence((s) => ({ ...s, spacePresence: [member('h1', 'host-1', {}, 5), member('h2', 'host-2', { sharedFolder: true })] })));
    expect(browsable()).toEqual(['host-2']);
  });

  it("browses nothing while the Space's owner has shared folders off", () => {
    const { notice, browsable } = mount();
    notice('h1', true);
    act(() =>
      writeShareHost(
        shareHost({ enabled: false, ready: false, spaceId: 's', spaceName: undefined, spaceOff: true, spaces: {}, viewers: [] }),
      ),
    );
    expect(browsable()).toEqual([]);
  });

  it('forgets every grant while the owner has shared folders off, since a host cannot revoke one then', () => {
    const { notice, browsable } = mount();
    notice('h1', true);
    const host = (spaceOff: boolean) =>
      writeShareHost(shareHost({ enabled: false, ready: false, spaceId: 's', spaceName: undefined, spaceOff, spaces: {}, viewers: [] }));
    act(() => host(true));
    act(() => host(false));
    expect(browsable()).toEqual(['host-2']);
  });

  it('keeps the same set while presence changes nothing it shows', () => {
    const { hook } = mount();
    const first = hook.result.current.browsable;
    act(() => writePresence((s) => ({ ...s, spacePresence: [...s.spacePresence] })));
    expect(hook.result.current.browsable).toBe(first);
  });
});
