// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { writeSettings } from '../lib/settings';
import { SOUNDBOARD_POSITION_COUNT } from '../lib/soundboardPositions';
import { useSoundboardBindings } from './useSoundboardBindings';

describe('useSoundboardBindings', () => {
  it('reads every list normalized, however it was stored', () => {
    writeSettings({
      soundboardHotkeys: [],
      soundboardMidiNotes: ['not a note'] as never,
      soundboardGroupHotkeys: { drums: 7 } as never,
      soundboardGroupMidiNotes: [] as never,
    });
    const { result } = renderHook(() => useSoundboardBindings());

    expect(result.current.hotkeys).toHaveLength(SOUNDBOARD_POSITION_COUNT);
    expect(result.current.midiNotes).toHaveLength(SOUNDBOARD_POSITION_COUNT);
    expect(result.current.midiNotes[0]).toBeNull();
    expect(result.current.groupHotkeys).toEqual({});
    expect(result.current.groupMidiNotes).toEqual({});
  });

  it('keeps each list the same object until that list is written', () => {
    writeSettings({ soundboardHotkeys: ['F1'], soundboardGroupHotkeys: {} });
    const { result, rerender } = renderHook(() => useSoundboardBindings());
    const hotkeys = result.current.hotkeys;

    rerender();
    act(() => result.current.setGroupHotkeys({ drums: 'F2' }));
    expect(result.current.hotkeys).toBe(hotkeys);

    act(() => result.current.setHotkeys(result.current.hotkeys.map((k, i) => (i === 1 ? 'F3' : k))));
    expect(result.current.hotkeys).not.toBe(hotkeys);
    expect(result.current.hotkeys.slice(0, 2)).toEqual(['F1', 'F3']);
  });
});
