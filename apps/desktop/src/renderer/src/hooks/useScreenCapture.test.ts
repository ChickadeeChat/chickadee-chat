// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage } from '@chickadee/shared';
import type { SetMirror } from '../lib/localPeer';
import type { MediaProfile } from '../webrtc/mediaProfile';
import { FakeMediaStream } from '../webrtc/rtcFakes';
import { useScreenCapture } from './useScreenCapture';

/**
 * What a share tells the room, through the screen mirror it sets on the Local
 * Peer (logged here as the message it goes out as). Peers match incoming stream
 * ids against the id announced, and replaceTrack keeps the msid a sender was
 * created with, so a restart must announce the SAME wire stream, not a fresh one.
 */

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

function setup(disposedRef: { current: boolean } = { current: false }) {
  const sent: ClientMessage[] = [];
  const view = renderHook(() =>
    useScreenCapture({
      setOutbound: vi.fn(),
      profileRef: { current: { screenConstraints: {} } as unknown as MediaProfile },
      disposedRef,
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
    expect(id).toMatch(/^stream-/);

    act(() => view.result.current.stopScreenShare());
    act(() => view.result.current.startScreenShare('screen:1', false));
    await flush();
    expect(announced()).toEqual([id, null, id]);
  });

  describe('a pick that does not become a share', () => {
    it('stops the native audio capture when the mesh was torn down during the pick', async () => {
      const stopScreenAudioCapture = vi.fn();
      Object.assign(window.chickadee, { stopScreenAudioCapture });
      const { view } = setup({ current: true });
      act(() => view.result.current.startScreenShare('window:1:0', true));
      await flush();
      expect(stopScreenAudioCapture).toHaveBeenCalled();
    });

    it('stops it when getDisplayMedia fails after a process-audio pick', async () => {
      const stopScreenAudioCapture = vi.fn();
      Object.assign(window.chickadee, { stopScreenAudioCapture, setShareSource: vi.fn(() => Promise.resolve('process')) });
      vi.mocked(navigator.mediaDevices.getDisplayMedia).mockRejectedValueOnce(new Error('denied'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { view } = setup();
      act(() => view.result.current.startScreenShare('window:1:0', true));
      await flush();
      expect(stopScreenAudioCapture).toHaveBeenCalled();
    });

    it('ignores a second pick while the first is in flight', async () => {
      const { view } = setup();
      act(() => {
        view.result.current.startScreenShare('screen:1', false);
        view.result.current.startScreenShare('screen:2', false);
      });
      await flush();
      expect(window.chickadee.setShareSource).toHaveBeenCalledTimes(1);
    });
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
