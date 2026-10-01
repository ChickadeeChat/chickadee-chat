// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Peer, ServerMessage } from '@chickadee/shared';
import { resetPresence, writePresence } from '../lib/presence';
import { writeSettings } from '../lib/settings';
import { applyPresenceUpdate } from '../hooks/presenceReducer';
import type { ParticipantTileProps } from './ParticipantTile';
import { PeerTile } from './PeerTile';

/** What each peer's tile was last handed, by peer id. */
const tiles = vi.hoisted(() => ({} as Record<string, ParticipantTileProps>));
vi.mock('./ParticipantTile', () => ({
  ParticipantTile: (props: ParticipantTileProps) => {
    tiles[props.peerId ?? ''] = props;
    return <span>{props.displayName}</span>;
  },
}));

const peer = (id: string): Peer =>
  ({ id, userId: `user-${id}`, displayName: id, muted: false, speaking: false, cameraOn: false, screenStreamId: null, deafened: false }) as Peer;

beforeEach(() => {
  // jsdom has no AudioContext: the shared one logs and the tile plays nothing.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resetPresence();
  writePresence((s) => ({ ...s, peers: [peer('a'), peer('b')] }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PeerTile', () => {
  it("re-renders only the tile of the peer whose speaking changed", () => {
    const commits: Record<string, number> = { a: 0, b: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    const props = { cameraStream: null, windowVisible: true, selfDeafened: false };
    render(
      <>
        <Profiler id="a" onRender={onRender}><PeerTile {...props} peerId="a" /></Profiler>
        <Profiler id="b" onRender={onRender}><PeerTile {...props} peerId="b" /></Profiler>
      </>,
    );
    commits.a = 0;
    commits.b = 0;

    act(() =>
      writePresence((s) =>
        applyPresenceUpdate(s, { type: 'speaking-state', from: 'a', speaking: true } as ServerMessage),
      ),
    );

    expect(commits).toEqual({ a: 1, b: 0 });
  });

  it('renders nothing once its peer has left', () => {
    const { container } = render(<PeerTile cameraStream={null} peerId="a" selfDeafened={false} />);
    act(() => writePresence((s) => applyPresenceUpdate(s, { type: 'peer-left', peerId: 'a' } as ServerMessage)));
    expect(container.innerHTML).toBe('');
  });

  it('plays the peer at its level times the output volume, silent while we are deafened', () => {
    writeSettings({ outputVolume: 1.5, normalizeVoices: true, soundboardMutedUsers: ['user-a'] });
    const { rerender } = render(<PeerTile cameraStream={null} peerId="a" peerVolume={0.5} selfDeafened={false} />);
    expect(tiles.a).toMatchObject({ volume: 0.75, normalize: true, soundboardMuted: true });

    act(() => writeSettings({ outputVolume: 2, normalizeVoices: false, soundboardMutedUsers: [] }));
    expect(tiles.a).toMatchObject({ volume: 1, normalize: false, soundboardMuted: false });

    rerender(<PeerTile cameraStream={null} peerId="a" peerVolume={0.5} selfDeafened />);
    expect(tiles.a.volume).toBe(0);
  });
});
