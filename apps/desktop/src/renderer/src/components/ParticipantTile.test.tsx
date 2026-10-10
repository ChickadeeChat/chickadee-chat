// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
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

describe('the stage marker', () => {
  it('ringed and iconed when on stage', () => {
    const { container } = render(<ParticipantTile {...SELF} onStage="screen" />);
    expect(container.querySelector('.tile--on-stage')).not.toBeNull();
    expect(container.querySelector('.tile__stage-icon svg')).not.toBeNull();
  });

  it('plain otherwise', () => {
    const { container } = render(<ParticipantTile {...SELF} />);
    expect(container.querySelector('.tile--on-stage')).toBeNull();
    expect(container.querySelector('.tile__stage-icon')).toBeNull();
  });
});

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

describe('the voice-mute button', () => {
  const PEER = { ...SELF, isSelf: false, displayName: 'Them', peerId: 'p1' };

  it('calls onToggleMute with the peerId', () => {
    const onToggleMute = vi.fn();
    const { container } = render(<ParticipantTile {...PEER} onToggleMute={onToggleMute} />);
    fireEvent.click(container.querySelector('.tile__mute')!);
    expect(onToggleMute).toHaveBeenCalledWith('p1');
  });

  it('is marked on while the peer is at volume 0', () => {
    const { container } = render(<ParticipantTile {...PEER} onToggleMute={vi.fn()} peerVolume={0} />);
    expect(container.querySelector('.tile__mute--on')).not.toBeNull();
  });

  it('is absent on the self tile', () => {
    const { container } = render(<ParticipantTile {...SELF} onToggleMute={vi.fn()} />);
    expect(container.querySelector('.tile__mute')).toBeNull();
  });
});

describe('the soundboard mute badge', () => {
  it('shows a MusicOff icon in the name badge', () => {
    const { container } = render(<ParticipantTile {...SELF} isSelf={false} soundboardMuted />);
    expect(container.querySelector('.tile__badge .tile__badge-mute')).not.toBeNull();
  });
});
