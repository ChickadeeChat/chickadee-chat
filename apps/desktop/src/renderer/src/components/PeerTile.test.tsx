// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { resetPresence, writePresence } from '../lib/presence';
import { resetRemoteMedia, setRemoteMedia } from '../lib/remoteMedia';
import { setVolume } from '../lib/peerVolumes';
import { writeSettings } from '../lib/settings';
import { joinVideo, keepWatchable } from '../lib/videoSubscriptions';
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

const peer = (id: string): SeenPeer =>
  ({ id, userId: `user-${id}`, displayName: id, muted: false, speaking: false, cameraOn: false, screenStreamId: null, deafened: false }) as SeenPeer;

beforeEach(() => {
  // jsdom has no AudioContext: the shared one logs and the tile plays nothing.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  writeSettings({ peerVolumes: {} });
  resetPresence();
  resetRemoteMedia();
  writePresence((s) => ({ ...s, peers: [peer('a'), peer('b')] }));
});
afterEach(() => {
  keepWatchable([]);
  cleanup();
  vi.restoreAllMocks();
});

describe('PeerTile', () => {
  it("re-renders only the tile of the peer whose speaking changed", () => {
    const commits: Record<string, number> = { a: 0, b: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    const props = { windowVisible: true, selfDeafened: false };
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
    const { container } = render(<PeerTile peerId="a" selfDeafened={false} />);
    act(() => writePresence((s) => applyPresenceUpdate(s, { type: 'peer-left', peerId: 'a' } as ServerMessage)));
    expect(container.innerHTML).toBe('');
  });

  it('plays the peer at its own level, silent while we are deafened', () => {
    writeSettings({ normalizeVoices: true, soundboardMutedUsers: ['user-a'], peerVolumes: { 'user-a': 0.5 } });
    const { rerender } = render(<PeerTile peerId="a" selfDeafened={false} />);
    expect(tiles.a).toMatchObject({ volume: 0.5, peerVolume: 0.5, normalize: true, soundboardMuted: true });

    act(() => writeSettings({ normalizeVoices: false, soundboardMutedUsers: [] }));
    expect(tiles.a).toMatchObject({ volume: 0.5, normalize: false, soundboardMuted: false });

    rerender(<PeerTile peerId="a" selfDeafened />);
    expect(tiles.a).toMatchObject({ volume: 0, peerVolume: 0.5 });
  });

  it('follows a write to its own entry only', () => {
    const commits: Record<string, number> = { a: 0, b: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    const props = { windowVisible: true, selfDeafened: false };
    render(
      <>
        <Profiler id="a" onRender={onRender}><PeerTile {...props} peerId="a" /></Profiler>
        <Profiler id="b" onRender={onRender}><PeerTile {...props} peerId="b" /></Profiler>
      </>,
    );
    commits.a = 0;
    commits.b = 0;

    act(() => setVolume('voice', 'user-a', 0.25));

    expect(commits).toEqual({ a: 1, b: 0 });
    expect(tiles.a.volume).toBe(0.25);
  });

  it('re-renders only the tile whose peer link changed', () => {
    const commits: Record<string, number> = { a: 0, b: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    const props = { windowVisible: true, selfDeafened: false };
    const media = (health: 'ok' | 'unreachable') => ({
      cameraStream: null, cameraVideoId: null, cameraAudioId: null, screenStream: null, connectionState: 'connected' as const, health, weak: false,
    });
    setRemoteMedia(() => ({ a: media('ok'), b: media('ok') }));
    render(
      <>
        <Profiler id="a" onRender={onRender}><PeerTile {...props} peerId="a" /></Profiler>
        <Profiler id="b" onRender={onRender}><PeerTile {...props} peerId="b" /></Profiler>
      </>,
    );
    commits.a = 0;
    commits.b = 0;

    act(() => setRemoteMedia((prev) => ({ ...prev, a: media('unreachable') })));

    expect(commits).toEqual({ a: 1, b: 0 });
    expect(tiles.a.health).toBe('unreachable');
    expect(tiles.b.health).toBe('ok');
  });

  it('hands its tile a weak link only while weak connection warnings are on', () => {
    const media = { cameraStream: null, cameraVideoId: null, cameraAudioId: null, screenStream: null, connectionState: 'connected' as const, health: 'ok' as const, weak: true };
    setRemoteMedia(() => ({ a: media }));
    render(<PeerTile peerId="a" selfDeafened={false} />);
    expect(tiles.a.weak).toBe(true);
    act(() => writeSettings({ weakLinkWarnings: false }));
    expect(tiles.a.weak).toBe(false);
    act(() => writeSettings({ weakLinkWarnings: true }));
  });

  it('reads its own Watch and stage chip', () => {
    const commits: Record<string, number> = { a: 0, b: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    const props = { windowVisible: true, selfDeafened: false };
    render(
      <>
        <Profiler id="a" onRender={onRender}><PeerTile {...props} peerId="a" /></Profiler>
        <Profiler id="b" onRender={onRender}><PeerTile {...props} peerId="b" /></Profiler>
      </>,
    );
    commits.a = 0;
    commits.b = 0;

    act(() => joinVideo('user-a'));
    expect(commits).toEqual({ a: 1, b: 0 });
    expect(tiles.a.subscribed).toBe(true);
    expect(tiles.b.subscribed).toBe(false);

    act(() => writePresence((s) => ({ ...s, spotlightHolderId: 'b', spotlightKind: 'screen' })));
    expect(tiles.b.onStage).toBe('screen');
    expect(tiles.a.onStage).toBeNull();
  });
});
