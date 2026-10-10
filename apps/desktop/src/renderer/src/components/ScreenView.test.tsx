// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeSettings } from '../lib/settings';
import { FakeMediaStream } from '../webrtc/rtcFakes';
import { ScreenView } from './ScreenView';

const { createMediaStreamSource, gains } = vi.hoisted(() => ({
  createMediaStreamSource: vi.fn(),
  gains: [] as { gain: { value: number } }[],
}));
vi.mock('../lib/audioContext', () => {
  const node = () => {
    const gain = { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } };
    gains.push(gain);
    return gain;
  };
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
    color="#336699"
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
  it("plays a peer's share audio at its level times the output volume, silent while we are deafened", () => {
    writeSettings({ outputVolume: 2 });
    const stream = new FakeMediaStream([track('video', 'v'), track('audio', 'a')]) as unknown as MediaStream;
    const view = (selfDeafened: boolean) => (
      <ScreenView
        displayName="Ada"
        color="#336699"
        isSelf={false}
        kind="screen"
        stream={stream}
        screenAudioLevel={0.4}
        fillScreen={false}
        onToggleFillScreen={() => {}}
        selfMuted={false}
        selfDeafened={selfDeafened}
      />
    );
    const { rerender } = render(view(false));
    expect(gains.at(-1)?.gain.value).toBe(0.8);
    rerender(view(true));
    expect(gains.at(-1)?.gain.value).toBe(0);
  });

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

  it('offers "Take off stage" only when given the callback', () => {
    const stream = new FakeMediaStream([track('video', 'v')]) as unknown as MediaStream;
    const { queryByLabelText, rerender } = render(stage(stream));
    expect(queryByLabelText('Take off stage')).toBeNull();

    const onTakeOffStage = vi.fn();
    rerender(
      <ScreenView
        displayName="Me"
        color="#336699"
        isSelf
        kind="camera"
        stream={stream}
        onTakeOffStage={onTakeOffStage}
        fillScreen={false}
        onToggleFillScreen={() => {}}
        selfMuted={false}
        selfDeafened={false}
      />,
    );
    fireEvent.click(queryByLabelText('Take off stage') as HTMLElement);
    expect(onTakeOffStage).toHaveBeenCalledTimes(1);
  });
});
