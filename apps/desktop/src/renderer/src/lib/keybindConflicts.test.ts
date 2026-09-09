import { describe, expect, it } from 'vitest';
import {
  KEYBIND_LABELS,
  type KeybindEntry,
  type KeybindSettingKey,
  collectKeybindEntries,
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
  ttsToggleKey: '',
  ttsStopKey: '',
  leaveRoomKey: '',
  compactModeKey: '',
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
  // surface — this is the collision the old per-array dedupe could never see.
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

