// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTransmitting, writeTransmitting } from '../lib/transmit';
import { ParticipantTile } from './ParticipantTile';

const SELF = { displayName: 'Me', isSelf: true, muted: false, cameraOn: false, cameraStream: null, color: '#336699' };

beforeEach(() => {
  // jsdom has no AudioContext: the shared one logs and the tile plays nothing.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resetTransmitting();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ringed = (container: HTMLElement): boolean => container.querySelector('.tile__avatar--speaking') !== null;

describe('the self tile', () => {
  it('rings while we transmit', () => {
    const { container } = render(<ParticipantTile {...SELF} />);
    const transmit = (on: boolean): void => act(() => writeTransmitting(on));
    expect(ringed(container)).toBe(false);

    transmit(true);
    expect(ringed(container)).toBe(true);
    transmit(false);
    expect(ringed(container)).toBe(false);
  });

  it('re-renders on our own edge, and a remote tile beside it does not', () => {
    const commits: Record<string, number> = { self: 0, peer: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    render(
      <>
        <Profiler id="self" onRender={onRender}><ParticipantTile {...SELF} /></Profiler>
        <Profiler id="peer" onRender={onRender}><ParticipantTile {...SELF} isSelf={false} displayName="Them" /></Profiler>
      </>,
    );
    commits.self = 0;
    commits.peer = 0;

    act(() => writeTransmitting(true));

    expect(commits).toEqual({ self: 1, peer: 0 });
  });
});
