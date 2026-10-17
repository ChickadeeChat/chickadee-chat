// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

type Devices = typeof import('./useMediaDevices');

const mic = { kind: 'audioinput', deviceId: 'mic-1', label: 'Headset' };
const cam = { kind: 'videoinput', deviceId: 'cam-1', label: 'Webcam' };

let devices: Devices;
let enumerate: ReturnType<typeof vi.fn>;
let add: ReturnType<typeof vi.fn>;
let remove: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  // The list is module state, so each test gets a fresh module.
  vi.resetModules();
  enumerate = vi.fn().mockResolvedValue([mic, cam]);
  add = vi.fn();
  remove = vi.fn();
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { enumerateDevices: enumerate, addEventListener: add, removeEventListener: remove } });
  devices = await import('./useMediaDevices');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the shared device scan', () => {
  it('scans once for two readers and removes the listener only when the last unmounts', async () => {
    const a = renderHook(() => devices.useMediaDevices());
    const b = renderHook(() => devices.useMediaDevices());
    await waitFor(() => expect(a.result.current.scanned).toBe(true));
    expect(enumerate).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
    expect(b.result.current.inputs).toEqual([{ deviceId: 'mic-1', label: 'Headset' }]);

    a.unmount();
    expect(remove).not.toHaveBeenCalled();
    b.unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('shows the last list at once on a remount, then refreshes', async () => {
    const first = renderHook(() => devices.useMediaDevices());
    await waitFor(() => expect(first.result.current.scanned).toBe(true));
    first.unmount();

    let release!: (list: unknown[]) => void;
    enumerate.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    const again = renderHook(() => devices.useMediaDevices());
    expect(again.result.current.inputs).toHaveLength(1);

    await act(async () => release([mic, { kind: 'audioinput', deviceId: 'mic-2', label: 'USB' }]));
    expect(again.result.current.inputs).toHaveLength(2);
  });

  it('starts nothing for an inactive reader', () => {
    const { result } = renderHook(() => devices.useMediaDevices(false));
    expect(enumerate).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    expect(result.current.scanned).toBe(false);
  });

  it('rescans on devicechange', async () => {
    const { result } = renderHook(() => devices.useMediaDevices());
    await waitFor(() => expect(result.current.scanned).toBe(true));
    enumerate.mockResolvedValueOnce([]);
    await act(async () => add.mock.calls[0]![1]());
    expect(result.current.inputs).toEqual([]);
  });

  it('reports a camera until a scan finds none', async () => {
    const { result } = renderHook(() => devices.useHasCamera());
    expect(result.current).toBe(true);
    await waitFor(() => expect(enumerate).toHaveBeenCalled());
    expect(result.current).toBe(true);

    enumerate.mockResolvedValueOnce([mic]);
    await act(async () => add.mock.calls[0]![1]());
    expect(result.current).toBe(false);
  });
});
