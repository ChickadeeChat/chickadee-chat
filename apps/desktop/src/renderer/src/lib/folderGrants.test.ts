// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from './peerBoxes';
import { resetPresence, writePresence } from './presence';
import { resetShareHost, writeShareHost } from './sharedFolderHost';
import { shareHost } from './sharedFolderPolicy';
import { store } from './settings';
import { applyFolderNotice, noteWelcome, resetFolderGrants, revokeFolderGrant, useBrowsableUserIds } from './folderGrants';

type Notice = Extract<ServerMessage, { type: 'shared-folder-notice' }>;

const member = (id: string, userId: string, extra: Partial<SeenPeer> = {}, leftAt?: number): SeenSpacePresence =>
  ({ peer: { id, userId, displayName: userId, status: 'online', ...extra } as SeenPeer, roomId: null, ...(leftAt ? { leftAt } : {}) }) as SeenSpacePresence;

beforeEach(() => {
  resetFolderGrants();
  resetShareHost();
  resetPresence();
  writePresence((s) => ({
    ...s,
    spacePresence: [member('h1', 'host-1'), member('h2', 'host-2', { sharedFolder: true }), member('me-s', store.getUserId(), { sharedFolder: true })],
  }));
});
afterEach(cleanup);

function mount() {
  const hook = renderHook(() => useBrowsableUserIds());
  const notice = (from: string, shared: boolean) =>
    act(() => applyFolderNotice({ type: 'shared-folder-notice', from, shared } as Notice));
  const browsable = () => [...hook.result.current].sort();
  return { hook, notice, browsable };
}

describe('folderGrants', () => {
  it('browses an Everyone-mode sharer and a host that granted it, never itself', () => {
    const { notice, browsable } = mount();
    expect(browsable()).toEqual(['host-2']);
    notice('h1', true);
    expect(browsable()).toEqual(['host-1', 'host-2']);
    notice('h1', false);
    expect(browsable()).toEqual(['host-2']);
  });

  it('forgets every grant on a new session, but not on a repeat welcome', () => {
    const { notice, browsable } = mount();
    act(() => noteWelcome('me-s'));
    notice('h1', true);
    act(() => noteWelcome('me-s'));
    expect(browsable()).toContain('host-1');
    act(() => noteWelcome('me-s2'));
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
    const first = hook.result.current;
    act(() => writePresence((s) => ({ ...s, spacePresence: [...s.spacePresence] })));
    expect(hook.result.current).toBe(first);
  });

  it("a refused host's grant ends", () => {
    const { notice, browsable } = mount();
    notice('h1', true);
    act(() => revokeFolderGrant('h1'));
    expect(browsable()).toEqual(['host-2']);
  });

  it('keeps a grant re-sent after the switch returns through a repeat welcome', () => {
    const { notice, browsable } = mount();
    const host = (spaceOff: boolean) =>
      writeShareHost(shareHost({ enabled: false, ready: false, spaceId: 's', spaceName: undefined, spaceOff, spaces: {}, viewers: [] }));
    act(() => noteWelcome('me-s'));
    act(() => host(true));
    act(() => host(false));
    notice('h1', true);
    act(() => noteWelcome('me-s'));
    expect(browsable()).toContain('host-1');
  });
});
