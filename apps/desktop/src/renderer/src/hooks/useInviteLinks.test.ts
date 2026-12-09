// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { afterEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { closeModal, readOpenModal } from '../lib/modals';
import { useInviteLinks } from './useInviteLinks';

const KEY = 'k'.repeat(43);
const LINK = `chickadee-chat://join/#join=${encodeURIComponent(`space-1#${KEY}`)}`;

function bridge(links: (string | null)[]) {
  let announce = (): void => {};
  window.chickadee = {
    takeInviteLink: vi.fn(async () => links.shift() ?? null),
    onInviteLink: (fn: () => void) => {
      announce = fn;
      return () => {};
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  return { announce: () => act(async () => announce()) };
}

afterEach(() => closeModal());

it("opens Join with the launch's link code, then with a later launch's", async () => {
  const { announce } = bridge([LINK, LINK.replace('space-1', 'space-2')]);
  renderHook(() => useInviteLinks());
  await act(async () => {});
  expect(readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'join', code: `space-1#${KEY}` });
  await announce();
  expect(readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'join', code: `space-2#${KEY}` });
});

it('opens nothing for a launch with no link, or a link with no #join= fragment', async () => {
  const { announce } = bridge([null, 'chickadee-chat://settings']);
  renderHook(() => useInviteLinks());
  await act(async () => {});
  await announce();
  expect(readOpenModal()).toBeNull();
});
