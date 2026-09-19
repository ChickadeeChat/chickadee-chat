// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useKeybindConflicts } from './useKeybindConflicts';
import { useMidiConflicts } from './useMidiConflicts';

// Before the imports above run: the settings store reads the bridge at load.
// 'gone' is a group deleted since its key and note were bound.
vi.hoisted(() => {
  window.chickadee = {
    settings: {
      chatPanelKey: 'F5',
      muteKey: 'F6',
      keybindMidiNotes: { chatPanelKey: 40, muteKey: 41 },
      soundboardGroupHotkeys: { party: 'F5', gone: 'F6' },
      soundboardGroupMidiNotes: { party: 40, gone: 41 },
    },
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], groups: [{ id: 'party', name: 'Party' }] }),
      onLibraryChanged: () => () => {},
    },
  } as unknown as typeof window.chickadee;
});

/**
 * The group half of every conflict warning comes from the library itself, so
 * each editor names a group the same way and none counts a deleted group's
 * leftover binding. The control-bar menus and the Chat tab used to pass no
 * groups at all.
 */
describe('binding conflicts read the groups from the library', () => {
  it('names the group a key collides with, and ignores a deleted group\'s key', async () => {
    const { result } = renderHook(() => useKeybindConflicts());
    await act(async () => {});

    expect(result.current('chatPanelKey')).toBe('Also bound to Group "Party"');
    expect(result.current('muteKey')).toBeUndefined();
  });

  it('names the group a note collides with, and ignores a deleted group\'s note', async () => {
    const { result } = renderHook(() => useMidiConflicts());
    await act(async () => {});

    expect(result.current('chatPanelKey')).toBe('Also on this note: Group "Party", which never fires');
    expect(result.current('muteKey')).toBeUndefined();
  });
});
