// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { readSetting, writeSettings } from '../lib/settings';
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
    act(() => result.current.setGroupKey('drums', 'F2'));
    expect(result.current.hotkeys).toBe(hotkeys);

    act(() => result.current.setKeyAt(1, 'F3'));
    expect(result.current.hotkeys).not.toBe(hotkeys);
    expect(result.current.hotkeys.slice(0, 2)).toEqual(['F1', 'F3']);
  });

  it('writes one binding over what is stored, past the end of a short list too', () => {
    writeSettings({
      soundboardHotkeys: ['F1'],
      soundboardMidiNotes: [],
      soundboardGroupHotkeys: { drums: 'F2' },
      soundboardGroupMidiNotes: { drums: 5 },
    });
    const { result } = renderHook(() => useSoundboardBindings());

    act(() => result.current.setKeyAt(24, 'F9'));
    act(() => result.current.setNoteAt(24, 7));
    act(() => result.current.setGroupKey('bass', 'F3'));
    act(() => result.current.setGroupNote('drums', null));
    const keys = readSetting('soundboardHotkeys');
    expect([keys.length, keys[0], keys[24]]).toEqual([SOUNDBOARD_POSITION_COUNT, 'F1', 'F9']);
    expect(readSetting('soundboardMidiNotes')[24]).toBe(7);
    expect(readSetting('soundboardGroupHotkeys')).toEqual({ drums: 'F2', bass: 'F3' });
    expect(readSetting('soundboardGroupMidiNotes')).toEqual({ drums: null });
  });
});
