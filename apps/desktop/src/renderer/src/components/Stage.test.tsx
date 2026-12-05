// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { StageHolder } from '../hooks/useStage';
import { readSetting, writeSetting } from '../lib/settings';
import type { StageView } from '../lib/stage';
import { popOutStage } from '../lib/stageWindow';
import { Stage } from './Stage';

const joinVideo = vi.hoisted(() => vi.fn());
const leaveVideo = vi.hoisted(() => vi.fn());
vi.mock('../lib/videoSubscriptions', () => ({ joinVideo, leaveVideo }));
const screenViewProps = vi.hoisted(
  () => ({}) as { screenAudioLevel?: number; onScreenAudioVolumeChange: (v: number) => void; onPopOut?: () => void; onContextMenu?: unknown },
);
vi.mock('./ScreenView', () => ({
  ScreenView: (props: { displayName: string; kind: string } & typeof screenViewProps) => {
    Object.assign(screenViewProps, props);
    return <span data-testid="screen-view">{props.displayName}:{props.kind}</span>;
  },
}));

const holder: StageHolder = { self: false, peerId: 'p1', userId: 'u1', name: 'Ada', avatarUrl: null, color: '#ff6700' };
const view = (show: StageView['show'], kind: StageView['kind'] = 'screen'): StageView => ({
  self: false,
  peerId: 'p1',
  userId: 'u1',
  kind,
  show,
});

const renderStage = (v: StageView, inWindow = false) =>
  render(
    <Stage
      view={v}
      stream={null}
      holder={holder}
      fillScreen={false}
      onToggleFillScreen={vi.fn()}
      selfMuted={false}
      selfDeafened={false}
      windowVisible
      watcherNames={[]}
      inWindow={inWindow}
    />,
  );

afterEach(() => {
  cleanup();
  joinVideo.mockClear();
  leaveVideo.mockClear();
});

describe('Stage', () => {
  it('waiting names what it waits for and offers Stop watching, which leaves the holder', () => {
    const { container, rerender } = renderStage(view('waiting'));
    expect(container.textContent).toContain("Connecting to Ada's screen…");
    const stop = container.querySelector('button');
    expect(stop?.textContent).toContain('Stop watching');
    stop?.click();
    expect(leaveVideo).toHaveBeenCalledWith('u1');

    rerender(
      <Stage
        view={view('waiting', 'camera')}
        stream={null}
        holder={holder}
        fillScreen={false}
        onToggleFillScreen={vi.fn()}
        selfMuted={false}
        selfDeafened={false}
        windowVisible
        watcherNames={[]}
      />,
    );
    expect(container.textContent).toContain("Connecting to Ada's camera…");
  });

  it('watch offers a Watch button that joins the holder', () => {
    const { container } = renderStage(view('watch'));
    expect(container.textContent).toContain('Ada is streaming');
    container.querySelector('button')?.click();
    expect(joinVideo).toHaveBeenCalledWith('u1');
  });

  it('stream renders the ScreenView', () => {
    const { getByTestId, container } = renderStage(view('stream', 'camera'));
    expect(getByTestId('screen-view').textContent).toBe('Ada:camera');
    expect(container.querySelector('.stage__placeholder')).toBeNull();
  });

  it('offers Pop out and the right-click menu in the main window, neither in the stage window', () => {
    renderStage(view('stream'));
    expect(screenViewProps.onPopOut).toBe(popOutStage);
    expect(screenViewProps.onContextMenu).toBeTypeOf('function');
    cleanup();
    renderStage(view('stream'), true);
    expect(screenViewProps.onPopOut).toBeUndefined();
    expect(screenViewProps.onContextMenu).toBeUndefined();
  });

  it("a remote screen plays at the holder's saved screen level", () => {
    writeSetting('peerScreenVolumes', { u1: 0.4 });
    renderStage(view('stream'));
    expect(screenViewProps.screenAudioLevel).toBe(0.4);
    screenViewProps.onScreenAudioVolumeChange(1.5);
    expect(readSetting('peerScreenVolumes').u1).toBe(1.5);
    writeSetting('peerScreenVolumes', {});
  });
});
