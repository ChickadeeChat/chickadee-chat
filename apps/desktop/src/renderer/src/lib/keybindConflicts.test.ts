import { describe, expect, it } from 'vitest';
import {
  KEYBIND_LABELS,
  type KeybindEntry,
  type KeybindSettingKey,
  collectKeybindEntries,
  parseBindingId,
  collectMidiEntries,
  findKeybindConflicts,
  groupId,
  positionId,
} from './keybindConflicts';

const NO_KEYS: Record<KeybindSettingKey, string> = {
  pushToTalkKey: '',
  muteKey: '',
  deafenKey: '',
  cameraKey: '',
  screenShareKey: '',
  chatPanelKey: '',
  soundboardPanelKey: '',
  soundboardStopKey: '',
  soundboardMuteKey: '',
  ttsToggleKey: '',
  ttsStopKey: '',
  leaveRoomKey: '',
  compactModeKey: '',
  dndKey: '',
};

const entry = (id: string, accelerator: string): KeybindEntry => ({ id, label: id, accelerator });

describe('findKeybindConflicts', () => {
  it('reports nothing when every accelerator is distinct', () => {
    const found = findKeybindConflicts([entry('a', 'F1'), entry('b', 'F2'), entry('c', 'Ctrl+F1')]);
    expect([...found.keys()]).toEqual([]);
  });

  it('reports nothing for an empty list', () => {
    expect([...findKeybindConflicts([]).keys()]).toEqual([]);
  });

  it('never treats unbound entries as colliding with each other', () => {
    const found = findKeybindConflicts([entry('a', ''), entry('b', ''), entry('c', '')]);
    expect([...found.keys()]).toEqual([]);
  });

  it('names the other claimant on both sides of a collision', () => {
    const found = findKeybindConflicts([
      { id: 'muteKey', label: 'Mute', accelerator: 'F5' },
      { id: 'deafenKey', label: 'Deafen', accelerator: 'F5' },
    ]);
    expect(found.get('muteKey')).toEqual({ kind: 'both-fire', others: ['Deafen'] });
    expect(found.get('deafenKey')).toEqual({ kind: 'both-fire', others: ['Mute'] });
  });

  it('lists every other claimant when three or more share a key', () => {
    const found = findKeybindConflicts([
      { id: 'a', label: 'A', accelerator: 'F5' },
      { id: 'b', label: 'B', accelerator: 'F5' },
      { id: 'c', label: 'C', accelerator: 'F5' },
    ]);
    expect(found.get('a')?.others).toEqual(['B', 'C']);
    expect(found.get('c')?.others).toEqual(['A', 'B']);
  });

  // The load-bearing case: main's selectMatchingHotkeys resolves these two
  // deliberately (Ctrl+F5 wins when Ctrl is held, F5 fires alone otherwise), so
  // warning about them would be crying wolf about intended behaviour.
  it('does not report a bare binding against a modified one on the same base key', () => {
    const found = findKeybindConflicts([entry('bare', 'F5'), entry('modified', 'Ctrl+F5')]);
    expect([...found.keys()]).toEqual([]);
  });

  it('does not report two different modifier sets on the same base key', () => {
    const found = findKeybindConflicts([
      entry('ctrl', 'Ctrl+F5'),
      entry('alt', 'Alt+F5'),
      entry('both', 'Ctrl+Alt+F5'),
    ]);
    expect([...found.keys()]).toEqual([]);
  });

  it('reports identical modified accelerators', () => {
    const found = findKeybindConflicts([entry('a', 'Ctrl+Shift+K'), entry('b', 'Ctrl+Shift+K')]);
    expect(found.get('a')).toEqual({ kind: 'both-fire', others: ['b'] });
  });
});

describe('collectKeybindEntries', () => {
  it('emits one entry per named binding, labelled from KEYBIND_LABELS', () => {
    const entries = collectKeybindEntries(NO_KEYS, []);
    expect(entries).toHaveLength(Object.keys(KEYBIND_LABELS).length);
    for (const [key, label] of Object.entries(KEYBIND_LABELS)) {
      expect(entries.find((e) => e.id === key)?.label).toBe(label);
    }
  });

  it('numbers soundboard positions from 1 while keying them from 0', () => {
    const entries = collectKeybindEntries(NO_KEYS, ['F1', 'F2']);
    const first = entries.find((e) => e.id === positionId(0));
    expect(first).toEqual({ id: 'position:0', label: 'Soundboard position 1', accelerator: 'F1' });
  });

  // The two halves share one keyboard, so a position taking the mute key has to
  // surface: this is the collision the old per-array dedupe could never see.
  it('finds a collision between a named binding and a soundboard position', () => {
    const entries = collectKeybindEntries({ ...NO_KEYS, muteKey: 'F5' }, ['', 'F5']);
    const found = findKeybindConflicts(entries);
    expect(found.get('muteKey')).toEqual({ kind: 'both-fire', others: ['Soundboard position 2'] });
    // A position colliding with an ACTION still registers, so both fire.
    expect(found.get(positionId(1))).toEqual({ kind: 'both-fire', others: ['Mute'] });
  });

  it('finds a collision between two soundboard positions', () => {
    const found = findKeybindConflicts(collectKeybindEntries(NO_KEYS, ['F5', 'F6', 'F5']));
    expect(found.get(positionId(0))).toEqual({ kind: 'both-fire', others: ['Soundboard position 3'] });
    // resolveKeyBindings is first-wins, so the LATER position is dead, not noisy.
    expect(found.get(positionId(2))).toEqual({ kind: 'shadowed', others: ['Soundboard position 1'] });
    expect(found.get(positionId(1))).toBeUndefined();
  });

  it('collects group hotkeys and names them from the group list', () => {
    const groups = [{ id: 'g1', name: 'Memes' }];
    const entries = collectKeybindEntries(NO_KEYS, [], { g1: 'F9' }, groups);
    expect(entries.find((e) => e.id === groupId('g1'))).toEqual({
      id: 'group:g1',
      label: 'Group "Memes"',
      accelerator: 'F9',
    });
  });

  it('finds a collision between a soundboard position and a soundboard group', () => {
    const groups = [{ id: 'g1', name: 'Memes' }];
    const entries = collectKeybindEntries(NO_KEYS, ['F5'], { g1: 'F5' }, groups);
    const found = findKeybindConflicts(entries);
    expect(found.get(positionId(0))).toEqual({ kind: 'both-fire', others: ['Group "Memes"'] });
    expect(found.get(groupId('g1'))).toEqual({ kind: 'both-fire', others: ['Soundboard position 1'] });
  });

  it('finds a collision between two groups where the later is shadowed', () => {
    const groups = [
      { id: 'g1', name: 'First' },
      { id: 'g2', name: 'Second' },
    ];
    const entries = collectKeybindEntries(NO_KEYS, [], { g1: 'F8', g2: 'F8' }, groups);
    const found = findKeybindConflicts(entries);
    expect(found.get(groupId('g1'))).toEqual({ kind: 'both-fire', others: ['Group "Second"'] });
    expect(found.get(groupId('g2'))).toEqual({ kind: 'shadowed', others: ['Group "First"'] });
  });
});

const NO_NOTES: Record<string, number | null> = {};

describe('collectMidiEntries', () => {
  it('emits actions, then groups, then positions', () => {
    const entries = collectMidiEntries({ muteKey: 36 }, [37], { g1: 38 }, [{ id: 'g1', name: 'Memes' }]);
    const bound = entries.filter((e) => e.accelerator !== '');
    expect(bound.map((e) => e.id)).toEqual(['muteKey', groupId('g1'), positionId(0)]);
  });

  it('spells a note as an accelerator string and leaves an unbound one empty', () => {
    const entries = collectMidiEntries({ muteKey: 0, deafenKey: null }, [], NO_NOTES);
    expect(entries.find((e) => e.id === 'muteKey')?.accelerator).toBe('note:0');
    expect(entries.find((e) => e.id === 'deafenKey')?.accelerator).toBe('');
  });

  it('names every family the way the key path names it', () => {
    const entries = collectMidiEntries(NO_NOTES, [60], { g1: 61 }, [{ id: 'g1', name: 'Memes' }]);
    expect(entries.find((e) => e.id === positionId(0))?.label).toBe('Soundboard position 1');
    expect(entries.find((e) => e.id === groupId('g1'))?.label).toBe('Group "Memes"');
    expect(entries.find((e) => e.id === 'muteKey')?.label).toBe(KEYBIND_LABELS.muteKey);
  });
});

// MIDI dispatch is one Map lookup, so a duplicate note can only ever reach one
// binding: unlike a shared key, where two actions genuinely both fire.
describe('findKeybindConflicts with singleWinner', () => {
  it('gives the note to the first entry and shadows every other', () => {
    const entries = collectMidiEntries({ muteKey: 50 }, [50], { g1: 50 }, [{ id: 'g1', name: 'Memes' }]);
    const found = findKeybindConflicts(entries, { singleWinner: true });

    expect(found.get('muteKey')).toEqual({ kind: 'wins', others: ['Group "Memes"', 'Soundboard position 1'] });
    expect(found.get(groupId('g1'))).toEqual({ kind: 'shadowed', others: ['Mute'] });
    expect(found.get(positionId(0))).toEqual({ kind: 'shadowed', others: ['Mute'] });
  });

  it('reports nothing when every note is distinct', () => {
    const entries = collectMidiEntries({ muteKey: 50, deafenKey: 51 }, [52], NO_NOTES);
    expect(findKeybindConflicts(entries, { singleWinner: true }).size).toBe(0);
  });

  it('never collides unbound entries with each other', () => {
    const entries = collectMidiEntries({ muteKey: null, deafenKey: null }, [null, null], NO_NOTES);
    expect(findKeybindConflicts(entries, { singleWinner: true }).size).toBe(0);
  });

  // The same bucketing without the flag must keep reporting two actions as both firing.
  it('leaves the key path classification untouched', () => {
    const entries = collectKeybindEntries({ ...NO_KEYS, muteKey: 'F5', deafenKey: 'F5' }, []);
    const found = findKeybindConflicts(entries);
    expect(found.get('muteKey')).toEqual({ kind: 'both-fire', others: ['Deafen'] });
    expect(found.get('deafenKey')).toEqual({ kind: 'both-fire', others: ['Mute'] });
  });
});

describe('parseBindingId', () => {
  it('round-trips what the minters make', () => {
    expect(parseBindingId(positionId(4))).toEqual({ kind: 'position', position: 4 });
    expect(parseBindingId(groupId('party'))).toEqual({ kind: 'group', id: 'party' });
    expect(parseBindingId('muteKey')).toEqual({ kind: 'action', key: 'muteKey' });
  });

  // A dispatch reading null does nothing, which is what any of these must cost.
  it('refuses an id nothing could have minted', () => {
    expect(parseBindingId('position:seven')).toBeNull();
    expect(parseBindingId('group:')).toBeNull();
    expect(parseBindingId('notAnAction')).toBeNull();
    expect(parseBindingId('toString')).toBeNull();
  });
});
