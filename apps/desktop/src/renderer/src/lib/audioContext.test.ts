// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const setSinkId = vi.fn(() => Promise.resolve());

describe('the output sink', () => {
  it('follows outputDeviceId, and a context created later honors the stored one', async () => {
    window.chickadee = { settings: { userId: 'me', outputDeviceId: 'dev-a' }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
    vi.stubGlobal('AudioContext', class { state = 'running'; setSinkId = setSinkId; });
    const { writeSetting } = await import('./settings');
    const { getSharedAudioContext } = await import('./audioContext');

    getSharedAudioContext();
    expect(setSinkId).toHaveBeenLastCalledWith('dev-a');

    writeSetting('outputDeviceId', 'dev-b');
    expect(setSinkId).toHaveBeenLastCalledWith('dev-b');
    vi.unstubAllGlobals();
  });
});
