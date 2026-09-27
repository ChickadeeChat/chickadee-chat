// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMediaStream } from '../webrtc/rtcFakes';
import { ScreenView } from './ScreenView';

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

/** A peer's screen share on stage. */
const stage = (stream: MediaStream) => (
  <ScreenView
    displayName="Ada"
    isSelf={false}
    kind="screen"
    stream={stream}
    fillScreen={false}
    onToggleFillScreen={() => {}}
    selfMuted={false}
    selfDeafened={false}
  />
);

describe('ScreenView', () => {
  // "Share system / game audio" unchecked sends video alone, and createMediaStreamSource
  // throws on a stream with no audio track.
  it('builds no audio graph for a share without audio, and one when its audio arrives', () => {
    const stream = new FakeMediaStream([track('video', 'v')]) as unknown as MediaStream;
    const { rerender } = render(stage(stream));
    expect(sourced()).toEqual([]);

    // A share restarted with audio adds it to the same wire stream.
    stream.addTrack(track('audio', 'a'));
    rerender(stage(stream));
    expect(sourced()).toEqual([['a']]);
  });

  it('keeps the audio graph when the video arrives after the audio', () => {
    const stream = new FakeMediaStream([track('audio', 'a')]) as unknown as MediaStream;
    const { rerender } = render(stage(stream));

    stream.addTrack(track('video', 'v'));
    rerender(stage(stream));
    expect(sourced()).toEqual([['a']]);
  });
});
