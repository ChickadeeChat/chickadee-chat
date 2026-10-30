// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import type { SeenPeer } from '../../lib/peerBoxes';
import { resetPresence, writePresence } from '../../lib/presence';
import { contrastInk } from '../../lib/userColors';
import { readSetting, writeSetting } from '../../lib/settings';
import { leaveVideo, readVideoSubscriptions } from '../../lib/videoSubscriptions';
import { localCaptureFake as capture } from '../../lib/localCaptureFake';
import { SidebarLive } from './SidebarLive';

vi.mock('../../lib/localCapture', async () => (await import('../../lib/localCaptureFake')).localCaptureFake);

const STREAM = {} as MediaStream;

const alice = {
  id: 'a',
  userId: 'user-a',
  displayName: 'Alice',
  muted: false,
  speaking: false,
  cameraOn: false,
  screenStreamId: null,
  deafened: false,
} as SeenPeer;

function holdStage(holderId: string | null): void {
  act(() =>
    writePresence((s) => ({
      ...s,
      selfId: 'me',
      peers: [alice],
      spotlightHolderId: holderId,
      spotlightKind: holderId ? 'screen' : null,
    })),
  );
}

describe('SidebarLive', () => {
  beforeEach(() => {
    capture.reset();
    resetPresence();
  });
  afterEach(() => {
    cleanup();
    leaveVideo('user-a');
  });

  it('renders nothing when nothing is live', () => {
    const { container } = render(<SidebarLive />);
    expect(container.firstChild).toBeNull();
  });

  it('offers one stop card per thing we are actually sending', () => {
    const labels = (): (string | null)[] =>
      [...container.querySelectorAll('.live-row--stop')].map((row) => row.textContent);

    capture.set({ screen: STREAM });
    const { container } = render(<SidebarLive />);
    expect(labels()).toEqual(['Stop sharing screen']);

    act(() => capture.set({ screen: null, camera: STREAM }));
    expect(labels()).toEqual(['Stop sharing camera']);

    act(() => capture.set({ screen: STREAM }));
    expect(labels()).toEqual(['Stop sharing screen', 'Stop sharing camera']);

    const [screen, camera] = container.querySelectorAll<HTMLButtonElement>('.live-row--stop');
    screen.click();
    camera.click();
    expect(capture.stopScreenShare).toHaveBeenCalledTimes(1);
    expect(capture.stopCamera).toHaveBeenCalledTimes(1);
    expect(capture.toggleCamera).not.toHaveBeenCalled();
  });

  it('offers a peer holding the stage as one watch row that subscribes and leaves the dock', () => {
    holdStage('a');
    writeSetting('compactMode', true);
    const { container } = render(<SidebarLive />);
    const row = container.querySelector<HTMLButtonElement>('.live-row--watch');
    expect(row?.textContent).toContain('Alice is streaming');
    expect(container.querySelector('.live-row--stop')).toBeNull();

    act(() => row?.click());
    expect(readVideoSubscriptions()).toContain('user-a');
    expect(readSetting('compactMode')).toBe(false);
  });

  it('offers no watch row when we hold the stage ourselves', () => {
    holdStage('me');
    const { container } = render(<SidebarLive />);
    expect(container.firstChild).toBeNull();
  });

  it('shows both rows when we share while a peer holds the stage', () => {
    holdStage('a');
    capture.set({ screen: STREAM });
    const { container } = render(<SidebarLive />);
    expect(container.querySelector('.live-row--stop')).not.toBeNull();
    expect(container.querySelector('.live-row--watch')).not.toBeNull();
  });
});

describe('SidebarLive streamer face', () => {
  it('draws the streamer initial in the ink that reads on their colour', () => {
    resetPresence();
    act(() =>
      writePresence((s) => ({
        ...s,
        selfId: 'me',
        peers: [{ ...alice, accentColor: '#ffd60a' }],
        spotlightHolderId: 'a',
        spotlightKind: 'screen',
      })),
    );
    capture.reset();
    const { container } = render(<SidebarLive />);
    const face = container.querySelector<HTMLElement>('.avatar')!;
    expect(face.textContent).toBe('A');
    expect(face.style.color).toBe(contrastInk('#ffd60a'));
    cleanup();
  });
});
