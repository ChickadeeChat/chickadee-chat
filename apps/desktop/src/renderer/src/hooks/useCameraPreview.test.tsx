// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCameraPreview } from './useCameraPreview';

interface FakeTrack { stop: () => void }

function fakeStream(): { stream: MediaStream; tracks: FakeTrack[] } {
  const tracks: FakeTrack[] = [{ stop: vi.fn() }];
  return { stream: { getTracks: () => tracks } as unknown as MediaStream, tracks };
}

const getUserMedia = vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>();

beforeEach(() => {
  getUserMedia.mockReset();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia },
    configurable: true,
  });
});

afterEach(() => {
  // jsdom has no mediaDevices of its own; leave the global as we found it.
  delete (navigator as { mediaDevices?: unknown }).mediaDevices;
});

const BASE = { active: true, deviceId: 'cam-1', resolution: '720p', framerate: '30' };

describe('useCameraPreview', () => {
  it('opens nothing while inactive — the LED must not light because a tab was opened', () => {
    renderHook(() => useCameraPreview({ ...BASE, active: false }));
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('opens the chosen device with the mesh constraint builder', async () => {
    const { stream } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    const { result } = renderHook(() => useCameraPreview(BASE));
    await waitFor(() => expect(result.current.stream).toBe(stream));
    const video = getUserMedia.mock.calls[0][0].video as MediaTrackConstraints;
    expect(video.deviceId).toEqual({ exact: 'cam-1' });
    expect(video.height).toEqual({ ideal: 720 });
  });

  it('stops the tracks on unmount', async () => {
    const { stream, tracks } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    const { result, unmount } = renderHook(() => useCameraPreview(BASE));
    await waitFor(() => expect(result.current.stream).toBe(stream));
    unmount();
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
  });

  it('stops the old tracks and reopens when the device changes', async () => {
    const first = fakeStream();
    const second = fakeStream();
    getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    const { result, rerender } = renderHook((p) => useCameraPreview(p), { initialProps: BASE });
    await waitFor(() => expect(result.current.stream).toBe(first.stream));
    rerender({ ...BASE, deviceId: 'cam-2' });
    await waitFor(() => expect(result.current.stream).toBe(second.stream));
    expect(first.tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(second.tracks[0].stop).not.toHaveBeenCalled();
  });

  it('stops the tracks when deactivated', async () => {
    const { stream, tracks } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    const { result, rerender } = renderHook((p) => useCameraPreview(p), { initialProps: BASE });
    await waitFor(() => expect(result.current.stream).toBe(stream));
    act(() => rerender({ ...BASE, active: false }));
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(result.current.stream).toBeNull();
  });

  // The acquire resolving after its effect was already torn down is the one
  // path where a track can leak with no state pointing at it.
  it('stops a stream that resolves after the preview was cancelled', async () => {
    const { stream, tracks } = fakeStream();
    let resolve!: (s: MediaStream) => void;
    getUserMedia.mockReturnValue(new Promise<MediaStream>((r) => { resolve = r; }));
    const { unmount } = renderHook(() => useCameraPreview(BASE));
    unmount();
    await act(async () => { resolve(stream); });
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
  });

  it('reports a failure instead of throwing', async () => {
    getUserMedia.mockRejectedValue(new DOMException('busy', 'NotReadableError'));
    const { result } = renderHook(() => useCameraPreview(BASE));
    await waitFor(() => expect(result.current.error).toBe('Could not open the camera.'));
    expect(result.current.stream).toBeNull();
  });
});
