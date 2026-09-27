// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMediaStream } from '../webrtc/rtcFakes';
import { usePeerAudioGraph } from './usePeerAudioGraph';

const { createMediaStreamSource } = vi.hoisted(() => ({ createMediaStreamSource: vi.fn() }));
vi.mock('../lib/audioContext', () => {
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } });
  return {
    getSharedAudioContext: () => ({ createMediaStreamSource, createGain: node, destination: {} }),
    getMasterBus: () => null,
  };
});

beforeEach(() => {
  vi.stubGlobal('MediaStream', FakeMediaStream);
  createMediaStreamSource.mockReset().mockImplementation(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const track = (kind: 'audio' | 'video', id: string): MediaStreamTrack => ({ kind, id }) as MediaStreamTrack;

/** Every graph source built, as the audio track ids it was given. */
const sourced = (): string[][] =>
  createMediaStreamSource.mock.calls.map(([stream]) => (stream as MediaStream).getAudioTracks().map((t) => t.id));

describe('usePeerAudioGraph', () => {
  // createMediaStreamSource throws on a stream with no audio track.
  it('builds no graph for a camera with no voice, and one when the voice joins it', () => {
    const stream = new FakeMediaStream([track('video', 'v')]) as unknown as MediaStream;
    const { rerender } = renderHook(
      ({ cameraAudioId }: { cameraAudioId: string | null }) =>
        usePeerAudioGraph({ cameraStream: stream, cameraVideoId: 'v', cameraAudioId, isSelf: false, windowVisible: true }),
      { initialProps: { cameraAudioId: null as string | null } },
    );
    expect(sourced()).toEqual([]);

    stream.addTrack(track('audio', 'a'));
    rerender({ cameraAudioId: 'a' });
    expect(sourced()).toEqual([['a']]);
  });

  it('keeps the graph when the camera joins the voice', () => {
    const stream = new FakeMediaStream([track('audio', 'a')]) as unknown as MediaStream;
    const { rerender } = renderHook(
      ({ cameraVideoId }: { cameraVideoId: string | null }) =>
        usePeerAudioGraph({ cameraStream: stream, cameraVideoId, cameraAudioId: 'a', isSelf: false, windowVisible: true }),
      { initialProps: { cameraVideoId: null as string | null } },
    );

    stream.addTrack(track('video', 'v'));
    rerender({ cameraVideoId: 'v' });
    expect(sourced()).toEqual([['a']]);
  });
});
