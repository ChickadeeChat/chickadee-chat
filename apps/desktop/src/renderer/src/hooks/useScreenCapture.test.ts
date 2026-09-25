// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage } from '@chickadee/shared';
import type { SetMirror } from '../lib/localPeer';
import type { MediaProfile } from '../webrtc/mediaProfile';
import { useScreenCapture } from './useScreenCapture';

/**
 * What a share tells the room, through the screen mirror it sets on the Local
 * Peer (logged here as the message it goes out as). Peers match incoming stream
 * ids against the id announced, and replaceTrack keeps the msid a sender was
 * created with, so a restart must announce the SAME wire stream, not a fresh one.
 */

/** jsdom has no MediaStream; the hook builds its wire stream with `new MediaStream()`. */
class FakeMediaStream {
  static made = 0;
  readonly id = `wire-${(FakeMediaStream.made += 1)}`;
  private tracks = new Set<MediaStreamTrack>();
  getTracks = (): MediaStreamTrack[] => [...this.tracks];
  getVideoTracks = (): MediaStreamTrack[] => this.getTracks().filter((t) => t.kind === 'video');
  getAudioTracks = (): MediaStreamTrack[] => this.getTracks().filter((t) => t.kind === 'audio');
  addTrack = (t: MediaStreamTrack): void => void this.tracks.add(t);
  removeTrack = (t: MediaStreamTrack): void => void this.tracks.delete(t);
}

function capture(): MediaStream {
  const track = { kind: 'video', stop: vi.fn(), contentHint: '', onended: null } as unknown as MediaStreamTrack;
  return { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] } as unknown as MediaStream;
}

beforeEach(() => {
  vi.stubGlobal('MediaStream', FakeMediaStream);
  window.chickadee = { setShareSource: vi.fn(() => Promise.resolve('none')) } as unknown as typeof window.chickadee;
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia: vi.fn(() => Promise.resolve(capture())) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const flush = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

function setup() {
  const sent: ClientMessage[] = [];
  const view = renderHook(() =>
    useScreenCapture({
      linksRef: { current: new Map() },
      profileRef: { current: { screenConstraints: {} } as unknown as MediaProfile },
      disposedRef: { current: false },
      setMirror: ((type: string, payload: object) => void sent.push({ type, ...payload } as ClientMessage)) as SetMirror,
    }),
  );
  const announced = (): (string | null)[] => sent.flatMap((m) => (m.type === 'screen-state' ? [m.streamId] : []));
  return { view, sent, announced };
}

describe('useScreenCapture', () => {
  it('announces the wire stream while sharing, null once stopped, and the same id after a restart', async () => {
    const { view, sent, announced } = setup();
    sent.length = 0;

    act(() => view.result.current.startScreenShare('screen:1', false));
    await flush();
    const [id] = announced();
    expect(id).toMatch(/^wire-/);

    act(() => view.result.current.stopScreenShare());
    act(() => view.result.current.startScreenShare('screen:1', false));
    await flush();
    expect(announced()).toEqual([id, null, id]);
  });

  // A mesh teardown resets the capture without stopping the share, and whatever
  // the Local Peer last recorded is what the next socket is told.
  it('records the share as stopped when the capture state is reset', async () => {
    const { view, announced } = setup();
    act(() => view.result.current.startScreenShare('screen:1', false));
    await flush();
    act(() => view.result.current.resetScreenState());
    expect(announced().at(-1)).toBeNull();
  });
});
