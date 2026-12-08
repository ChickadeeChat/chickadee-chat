// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { closeModal, readOpenModal } from './modals';
import { joinRoom, resetCurrentRoom } from './currentRoom';
import { readSetting, writeSettings } from './settings';
import { localCaptureFake as capture } from './localCaptureFake';
import { toggleScreenShare, videoHalves } from './videoButton';

vi.mock('./localCapture', async () => (await import('./localCaptureFake')).localCaptureFake);

const STREAM = {} as MediaStream;

beforeEach(() => capture.reset());

describe('videoHalves', () => {
  it('shows the tab source with a dot while the other one runs', () => {
    expect(videoHalves({ camera: false, screen: false }, 'camera')).toEqual([{ source: 'camera', live: false, dot: false }]);
    expect(videoHalves({ camera: false, screen: false }, 'screen')).toEqual([{ source: 'screen', live: false, dot: false }]);
    expect(videoHalves({ camera: true, screen: false }, 'screen')).toEqual([{ source: 'screen', live: false, dot: true }]);
    expect(videoHalves({ camera: false, screen: true }, 'camera')).toEqual([{ source: 'camera', live: false, dot: true }]);
    expect(videoHalves({ camera: true, screen: false }, 'camera')).toEqual([{ source: 'camera', live: true, dot: false }]);
  });

  it('splits into Screen, Camera halves, without dots, while both run', () => {
    const both = [
      { source: 'screen', live: true, dot: false },
      { source: 'camera', live: true, dot: false },
    ];
    expect(videoHalves({ camera: true, screen: true }, 'camera')).toEqual(both);
    expect(videoHalves({ camera: true, screen: true }, 'screen')).toEqual(both);
  });
});

describe('leaving the split', () => {
  beforeEach(() => writeSettings({ defaultVideoAction: 'screen' }));

  it('moves the tab to the source still live', () => {
    writeSettings({ defaultVideoAction: 'camera' });
    capture.set({ camera: STREAM, screen: STREAM });
    capture.set({ camera: null });
    expect(readSetting('defaultVideoAction')).toBe('screen');
    capture.set({ camera: STREAM });
    capture.set({ screen: null });
    expect(readSetting('defaultVideoAction')).toBe('camera');
  });

  it('keeps the tab when one source stops alone', () => {
    capture.set({ camera: STREAM });
    capture.set({ camera: null });
    expect(readSetting('defaultVideoAction')).toBe('screen');
    capture.set({ camera: STREAM });
    writeSettings({ defaultVideoAction: 'camera' });
    capture.set({ camera: null });
    expect(readSetting('defaultVideoAction')).toBe('camera');
  });

  it('leaves the tab when both stop at once', () => {
    capture.set({ camera: STREAM, screen: STREAM });
    capture.set({ camera: null, screen: null });
    expect(readSetting('defaultVideoAction')).toBe('screen');
  });
});

describe('toggleScreenShare', () => {
  afterEach(() => {
    resetCurrentRoom();
    closeModal();
  });

  it('stops an active share', () => {
    capture.set({ screen: STREAM });
    toggleScreenShare();
    expect(capture.stopScreenShare).toHaveBeenCalledTimes(1);
    expect(readOpenModal()).toBeNull();
  });

  it('opens the picker in a room and does nothing outside one', () => {
    toggleScreenShare();
    expect(readOpenModal()).toBeNull();
    writeSettings({ spaces: [{ id: 's', name: 'S', rooms: [{ id: 'general', label: 'General', icon: 'i' }] }], activeSpaceId: 's' });
    joinRoom('general');
    toggleScreenShare();
    expect(readOpenModal()).toEqual({ kind: 'screenPicker' });
    expect(capture.stopScreenShare).not.toHaveBeenCalled();
  });
});
