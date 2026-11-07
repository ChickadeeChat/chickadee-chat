// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const engines = vi.hoisted(() => ({ ends: [] as (() => void)[], cancelSpeech: vi.fn(), stopKittenPreview: vi.fn() }));
vi.mock('./tts', () => ({
  cancelSpeech: engines.cancelSpeech,
  previewVoice: (_voice: string, _text: string | undefined, onEnd: () => void) => engines.ends.push(onEnd),
}));
vi.mock('./voiceOut', () => ({
  stopKittenPreview: engines.stopKittenPreview,
  previewKittenVoice: async (_voice: string, _text: unknown, _rate: unknown, onEnd: () => void) => engines.ends.push(onEnd),
}));

import { stopSpeechPreview, testPackVoice, testWindowsVoice, useSpeechPreview } from './speechPreview';

describe('speech preview', () => {
  it('shows Stop on the one button whose line is sounding, until it ends or is stopped', () => {
    const a = renderHook(() => useSpeechPreview('a'));
    const b = renderHook(() => useSpeechPreview('b'));

    act(() => testWindowsVoice('a', ''));
    expect([a.result.current, b.result.current]).toEqual([true, false]);

    act(() => testPackVoice('b', 'Rose'));
    expect(engines.cancelSpeech).toHaveBeenCalledTimes(1);
    expect([a.result.current, b.result.current]).toEqual([false, true]);

    // The stopped line's own end lands late and must not clear the new one.
    act(() => engines.ends[0]!());
    expect(b.result.current).toBe(true);

    act(() => engines.ends[1]!());
    expect(b.result.current).toBe(false);

    act(() => testPackVoice('b', 'Rose'));
    act(() => stopSpeechPreview());
    expect(engines.stopKittenPreview).toHaveBeenCalledTimes(1);
    expect(b.result.current).toBe(false);
  });
});
