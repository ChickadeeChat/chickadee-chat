// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoicePackStatus } from '../../../ipc/channels';
import { readSetting, writeSetting } from '../lib/settings';
import { useVoicePack } from './useVoicePack';

const missing: VoicePackStatus = { state: 'missing', bytes: 100, received: 0 };
const ready: VoicePackStatus = { state: 'ready', bytes: 100, received: 100 };

let progress: (s: VoicePackStatus) => void;
const off = vi.fn();
const pack = {
  status: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
  onProgress: vi.fn((listener: (s: VoicePackStatus) => void) => {
    progress = listener;
    return off;
  }),
};

beforeEach(() => {
  pack.status.mockResolvedValue(missing);
  vi.stubGlobal('chickadee', { voicePack: pack });
  (window as unknown as { chickadee: unknown }).chickadee = { voicePack: pack };
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('useVoicePack', () => {
  it('reads the status on mount and follows progress', async () => {
    const { result, unmount } = renderHook(() => useVoicePack());
    expect(result.current.status).toBeNull();
    await act(async () => {});
    expect(result.current.status).toEqual(missing);

    act(() => progress({ state: 'downloading', bytes: 100, received: 40 }));
    expect(result.current.status?.received).toBe(40);

    unmount();
    expect(off).toHaveBeenCalled();
  });

  it('adopts the status a download returns', async () => {
    pack.download.mockResolvedValue(ready);
    const { result } = renderHook(() => useVoicePack());
    await act(async () => {
      await result.current.download();
    });
    expect(result.current.status).toEqual(ready);
  });

  it('removing turns speak for me off and adopts the status', async () => {
    pack.remove.mockResolvedValue(missing);
    writeSetting('speakForMe', true);
    const { result } = renderHook(() => useVoicePack());
    await act(async () => {
      await result.current.remove();
    });
    expect(readSetting('speakForMe')).toBe(false);
    expect(result.current.status).toEqual(missing);
  });
});
