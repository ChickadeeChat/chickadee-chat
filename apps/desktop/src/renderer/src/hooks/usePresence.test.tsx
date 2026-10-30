// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { resetPresence, writePresence } from '../lib/presence';
import { applyPresenceUpdate } from './presenceReducer';
import { usePresence } from './usePresence';
import type { SignalingState } from './useSignaling';

const peer = (id: string): SeenPeer => ({ id, userId: `user-${id}`, displayName: id, speaking: false }) as SeenPeer;
const apply = (message: object): void =>
  act(() => writePresence((s) => applyPresenceUpdate(s, message as ServerMessage)));

function Probe<T>(props: { select: (s: SignalingState) => T; isEqual?: (a: T, b: T) => boolean; seen: T[] }) {
  props.seen.push(usePresence(props.select, props.isEqual));
  return null;
}

beforeEach(() => {
  resetPresence();
  writePresence((s) => ({ ...s, peers: [peer('a'), peer('b')] }));
});

describe('usePresence', () => {
  it('re-renders a reader only when its slice changes', () => {
    const ids: string[] = [];
    const speaking: (boolean | undefined)[] = [];
    render(
      <>
        <Probe select={(s) => s.peers.map((p) => p.id).join(',')} seen={ids} />
        <Probe select={(s) => s.peers.find((p) => p.id === 'a')?.speaking} seen={speaking} />
      </>,
    );

    apply({ type: 'speaking-state', from: 'a', speaking: true });

    expect(ids).toEqual(['a,b']);
    expect(speaking).toEqual([false, true]);
  });

  it('keeps an equal selection, so a fresh array does not re-render its reader', () => {
    const lists: string[][] = [];
    render(<Probe select={(s) => s.peers.map((p) => p.id)} isEqual={(a, b) => a.join() === b.join()} seen={lists} />);

    apply({ type: 'speaking-state', from: 'a', speaking: true });

    expect(lists).toHaveLength(1);
  });

  it('re-selects when the selector changes', () => {
    const names: string[] = [];
    const { rerender } = render(<Probe select={(s) => s.peers[0].displayName} seen={names} />);
    rerender(<Probe select={(s) => s.peers[1].displayName} seen={names} />);
    expect(names).toEqual(['a', 'b']);
  });
});
