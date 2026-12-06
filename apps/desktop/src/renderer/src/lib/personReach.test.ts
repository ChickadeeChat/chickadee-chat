// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from './peerBoxes';
import { applyFolderNotice, resetFolderGrants } from './folderGrants';
import { resetPresence, writePresence } from './presence';
import { store, writeSettings } from './settings';
import { resetShareHost, writeShareHost } from './sharedFolderHost';
import { shareHost } from './sharedFolderPolicy';
import { useKeyGate, usePersonReach } from './personReach';

type Notice = Extract<ServerMessage, { type: 'shared-folder-notice' }>;
type Link = ReturnType<typeof import('./spaceCipher').directLinkSummary>;

const cipher = vi.hoisted(() => ({ link: null as unknown as Link, listeners: new Set<() => void>() }));
vi.mock('./spaceCipher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./spaceCipher')>()),
  directLinkSummary: () => cipher.link,
  onLinkVerdicts: (listener: () => void) => {
    cipher.listeners.add(listener);
    return () => cipher.listeners.delete(listener);
  },
}));

const link = (linkable: string[], gates: [string, 'ours' | 'theirs'][] = []): Link => ({
  linkable: new Set(linkable),
  whisperable: new Set(linkable),
  gates: new Map(gates),
});
const verdictLands = (next: Link): void =>
  act(() => {
    cipher.link = next;
    cipher.listeners.forEach((l) => l());
  });

const member = (id: string, userId: string, extra: Partial<SeenPeer> = {}, leftAt?: number): SeenSpacePresence =>
  ({ peer: { id, userId, displayName: userId, status: 'online', ...extra } as SeenPeer, roomId: null, ...(leftAt ? { leftAt } : {}) }) as SeenSpacePresence;

const me = store.getUserId();
const roster = (): SeenSpacePresence[] => [member('h1', 'host-1'), member('h2', 'host-2', { sharedFolder: true }), member('me-s', me, { sharedFolder: true })];

beforeEach(() => {
  cipher.link = link(['host-1', 'host-2', me]);
  resetFolderGrants();
  resetShareHost();
  resetPresence();
  writeSettings({ chatEnabled: true, whispersEnabled: true });
  writePresence((s) => ({ ...s, spacePresence: roster() }));
});
afterEach(cleanup);

const notice = (from: string, shared: boolean): void => act(() => applyFolderNotice({ type: 'shared-folder-notice', from, shared } as Notice));
const spaceOff = (off: boolean): void =>
  act(() => writeShareHost(shareHost({ enabled: false, ready: false, spaceId: 's', spaceName: undefined, spaceOff: off, spaces: {}, viewers: [] })));
const browsable = (userId: string): boolean => renderHook(() => usePersonReach(userId)).result.current.browsable;

describe('usePersonReach', () => {
  it('browses an Everyone-mode sharer and a host that granted it, never itself', () => {
    const h1 = renderHook(() => usePersonReach('host-1'));
    expect(browsable('host-2')).toBe(true);
    expect(h1.result.current.browsable).toBe(false);
    notice('h1', true);
    expect(h1.result.current.browsable).toBe(true);
    notice('h1', false);
    expect(h1.result.current.browsable).toBe(false);
    expect(browsable(me)).toBe(false);
  });

  it('drops a host whose session left, even with its grant still held', () => {
    const h1 = renderHook(() => usePersonReach('host-1'));
    notice('h1', true);
    expect(h1.result.current.browsable).toBe(true);
    act(() => writePresence((s) => ({ ...s, spacePresence: [member('h1', 'host-1', {}, 5), member('h2', 'host-2', { sharedFolder: true })] })));
    expect(h1.result.current.browsable).toBe(false);
  });

  it("browses nothing while the Space's owner has shared folders off", () => {
    const h1 = renderHook(() => usePersonReach('host-1'));
    const h2 = renderHook(() => usePersonReach('host-2'));
    notice('h1', true);
    spaceOff(true);
    expect([h1.result.current.browsable, h2.result.current.browsable]).toEqual([false, false]);
  });

  it('a sharer we cannot link with is not browsable', () => {
    cipher.link = link(['host-1']);
    expect(browsable('host-2')).toBe(false);
  });

  it('a whisperable person is not whisperable while our Chat or Allow whispers is off', () => {
    const h1 = renderHook(() => usePersonReach('host-1'));
    expect(h1.result.current).toMatchObject({ linkable: true, whisperable: true });
    act(() => writeSettings({ chatEnabled: false }));
    expect(h1.result.current).toMatchObject({ linkable: true, whisperable: false });
    act(() => writeSettings({ chatEnabled: true, whispersEnabled: false }));
    expect(h1.result.current.whisperable).toBe(false);
  });

  it('re-renders a reader only when its own person changes', () => {
    cipher.link = link(['host-2']);
    const renders = { h1: 0, h2: 0 };
    renderHook(() => (renders.h1++, usePersonReach('host-1')));
    renderHook(() => (renders.h2++, usePersonReach('host-2')));
    renders.h1 = renders.h2 = 0;

    act(() => writePresence((s) => ({ ...s, peers: [...s.peers] })));
    expect(renders).toEqual({ h1: 0, h2: 0 });

    verdictLands(link(['host-1', 'host-2']));
    expect(renders).toEqual({ h1: 1, h2: 0 });
  });
});

describe('useKeyGate', () => {
  it("names the session's gate", () => {
    cipher.link = link([], [['h1', 'ours'], ['h2', 'theirs']]);
    expect(renderHook(() => useKeyGate('h1')).result.current).toBe('ours');
    expect(renderHook(() => useKeyGate('h2')).result.current).toBe('theirs');
    expect(renderHook(() => useKeyGate('me-s')).result.current).toBeUndefined();
  });
});
