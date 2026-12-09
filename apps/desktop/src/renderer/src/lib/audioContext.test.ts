// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { describe, expect, it, vi } from 'vitest';

const setSinkId = vi.fn(() => Promise.resolve());

describe('the output sink', () => {
  it('follows outputDeviceId, and a context created later honors the stored one', async () => {
    window.chickadee = { settings: { userId: 'me', outputDeviceId: 'dev-a' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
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

describe('playback stats for a report', () => {
  it('logs one line once audio has played, and nothing before', async () => {
    vi.resetModules();
    window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
    const playbackStats = { underrunEvents: 7, underrunDuration: 0.068, totalDuration: 360, averageLatency: 0.0574, maximumLatency: 0.0676 };
    vi.stubGlobal('AudioContext', class { state = 'running'; playbackStats = playbackStats; });
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { getSharedAudioContext, logPlaybackStats } = await import('./audioContext');

    logPlaybackStats();
    expect(info).not.toHaveBeenCalled();

    getSharedAudioContext();
    logPlaybackStats();
    expect(info).toHaveBeenCalledWith('[audio] running: 7 underruns (68 ms) in 6 min, latency avg 57 ms, max 68 ms');
    info.mockRestore();
    vi.unstubAllGlobals();
  });
});
