import { describe, expect, it } from 'vitest';
import { collectKeyBindings, isBindingLive, keyBindingsSignature, type FeatureGates, type KeyBindingSources } from './keyBindings';
import { SOUNDBOARD_POSITION_COUNT } from './soundboardPositions';

const NO_KEYS = {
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

/** Positions are index-aligned to a fixed-length array; build one from a sparse map. */
function positions(keys: Record<number, string>): string[] {
  return Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, i) => keys[i] ?? '');
}

const base: KeyBindingSources = {
  keys: NO_KEYS,
  positionKeys: positions({}),
  groupKeys: {},
  soundboardGlobal: true,
  soundboardCustomEnabled: true,
  chatEnabled: true,
  soundboardEnabled: true,
};

describe('collectKeyBindings', () => {
  it('carries every bound action and leaves out the unbound', () => {
    const out = collectKeyBindings({ ...base, keys: { ...NO_KEYS, muteKey: 'F5' } });
    expect(out).toEqual([{ id: 'muteKey', key: 'F5', global: true }]);
  });

  it('registers an action globally whatever the soundboard is set to', () => {
    const out = collectKeyBindings({ ...base, keys: { ...NO_KEYS, muteKey: 'F5' }, soundboardGlobal: false });
    expect(out[0]?.global).toBe(true);
  });

  it('takes positions and groups at the soundboard flag', () => {
    const out = collectKeyBindings({
      ...base,
      positionKeys: positions({ 2: 'F6' }),
      groupKeys: { g1: 'F7' },
      soundboardGlobal: false,
    });
    expect(out).toEqual([
      { id: 'group:g1', key: 'F7', global: false },
      { id: 'position:2', key: 'F6', global: false },
    ]);
  });

  // Main fires EVERY binding a key matches, so two positions on one key would
  // play two clips; the first wins here, before the list ever leaves.
  it('keeps the first of two positions sharing a key', () => {
    const out = collectKeyBindings({ ...base, positionKeys: positions({ 1: 'F6', 4: 'F6' }) });
    expect(out).toEqual([{ id: 'position:1', key: 'F6', global: true }]);
  });

  it('lets the display order decide a duplicate between two groups', () => {
    const out = collectKeyBindings({
      ...base,
      groupKeys: { a: 'F6', b: 'F6' },
      groups: [{ id: 'b' }, { id: 'a' }],
    });
    expect(out).toEqual([{ id: 'group:b', key: 'F6', global: true }]);
  });

  it('drops every position and group while the soundboard is inactive', () => {
    const out = collectKeyBindings({
      ...base,
      keys: { ...NO_KEYS, muteKey: 'F5' },
      positionKeys: positions({ 0: 'F6' }),
      groupKeys: { g1: 'F7' },
      soundboardCustomEnabled: false,
    });
    expect(out).toEqual([{ id: 'muteKey', key: 'F5', global: true }]);
  });

  // One table for both input paths, so a pad can never drive something a key
  // cannot. The stop key is the deliberate exception: presence announcements
  // still read aloud with chat off, so cancelling them has to stay reachable.
  it('silences the chat panel and the TTS toggle with chat off, never the stop key', () => {
    const keys = { ...NO_KEYS, muteKey: 'F8', chatPanelKey: 'F5', ttsToggleKey: 'F6', ttsStopKey: 'F7' };
    const ids = collectKeyBindings({ ...base, keys, chatEnabled: false }).map((b) => b.id);
    expect(ids).toEqual(['muteKey', 'ttsStopKey']);
  });

  it('silences the soundboard panel, stop and mute keys with the soundboard off', () => {
    const keys = { ...NO_KEYS, chatPanelKey: 'F6', soundboardPanelKey: 'F5', soundboardStopKey: 'F7', soundboardMuteKey: 'F8' };
    const ids = collectKeyBindings({ ...base, keys, soundboardEnabled: false }).map((b) => b.id);
    expect(ids).toEqual(['chatPanelKey']);
  });

  it('registers the stop and mute keys globally only when soundboard keys are', () => {
    const keys = { ...NO_KEYS, soundboardStopKey: 'F7', soundboardMuteKey: 'F8' };
    expect(collectKeyBindings({ ...base, keys, soundboardGlobal: false })).toEqual([
      { id: 'soundboardStopKey', key: 'F7', global: false },
      { id: 'soundboardMuteKey', key: 'F8', global: false },
    ]);
    expect(collectKeyBindings({ ...base, keys }).every((b) => b.global)).toBe(true);
  });
});

describe('keyBindingsSignature', () => {
  const one = [{ id: 'muteKey', key: 'F5', global: true }];

  it('reads the same for an equal list built twice', () => {
    expect(keyBindingsSignature(one)).toBe(keyBindingsSignature([{ id: 'muteKey', key: 'F5', global: true }]));
  });

  it('changes with the key, the global flag and the id', () => {
    expect(keyBindingsSignature(one)).not.toBe(keyBindingsSignature([{ id: 'muteKey', key: 'F6', global: true }]));
    expect(keyBindingsSignature(one)).not.toBe(keyBindingsSignature([{ id: 'muteKey', key: 'F5', global: false }]));
    expect(keyBindingsSignature(one)).not.toBe(keyBindingsSignature([{ id: 'deafenKey', key: 'F5', global: true }]));
  });
});

describe('isBindingLive', () => {
  const on: FeatureGates = { chatEnabled: true, soundboardEnabled: true, soundboardCustomEnabled: true };
  const soundboardActions = ['soundboardPanelKey', 'soundboardStopKey', 'soundboardMuteKey'];

  it('kills the chat panel and TTS toggle with chat off, never the stop or an unrelated key', () => {
    const gates = { ...on, chatEnabled: false };
    expect(isBindingLive('chatPanelKey', gates)).toBe(false);
    expect(isBindingLive('ttsToggleKey', gates)).toBe(false);
    expect(isBindingLive('ttsStopKey', gates)).toBe(true);
    expect(isBindingLive('muteKey', gates)).toBe(true);
  });

  it('kills the soundboard actions, positions and groups with the soundboard off', () => {
    const gates = { ...on, soundboardEnabled: false };
    for (const id of soundboardActions) expect(isBindingLive(id, gates)).toBe(false);
    expect(isBindingLive('position:0', gates)).toBe(false);
    expect(isBindingLive('group:g1', gates)).toBe(false);
    expect(isBindingLive('chatPanelKey', gates)).toBe(true);
  });

  it('kills positions and groups, not the soundboard actions, with custom sounds off', () => {
    const gates = { ...on, soundboardCustomEnabled: false };
    expect(isBindingLive('position:0', gates)).toBe(false);
    expect(isBindingLive('group:g1', gates)).toBe(false);
    for (const id of soundboardActions) expect(isBindingLive(id, gates)).toBe(true);
  });

  it('never counts an unknown id as live', () => {
    expect(isBindingLive('nonsense', on)).toBe(false);
    expect(isBindingLive('position:x', on)).toBe(false);
  });
});
