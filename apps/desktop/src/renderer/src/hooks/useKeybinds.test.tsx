// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyBinding, KeybindEdge } from '../../../ipc/channels';
import { KEYBIND_SETTING_KEYS, type KeybindSettingKey } from '../lib/keybindConflicts';
import { useKeyHookBlocked, writeKeyHookBlocked } from '../lib/keyHook';
import { writeSettings } from '../lib/settings';
import { useKeybinds, type KeybindAction, type KeybindsArgs } from './useKeybinds';

/**
 * The one dispatch both adapters enter. Main reports a raw press and release
 * (hotkeys.test.ts), so everything a binding MEANS is decided here: hold vs
 * toggle, what a position and a group id do, and the typing guard that applies
 * to a key and deliberately not to a pad.
 */

const bridge = vi.hoisted(() => ({
  pushed: [] as KeyBinding[][],
  edge: null as ((payload: KeybindEdge) => void) | null,
}));

beforeEach(() => {
  bridge.pushed.length = 0;
  bridge.edge = null;
  window.chickadee = {
    keybinds: {
      set: (bindings: KeyBinding[]) => {
        bridge.pushed.push(bindings);
        return Promise.resolve(false);
      },
      onEdge: (cb: (payload: KeybindEdge) => void) => {
        bridge.edge = cb;
        return () => {
          bridge.edge = null;
        };
      },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

const NO_KEYS = Object.fromEntries(KEYBIND_SETTING_KEYS.map((key) => [key, ''])) as Record<KeybindSettingKey, string>;

/** Every action records what it was asked to do, so one array reads as the whole story. */
function setup() {
  const ran: string[] = [];
  const action = (name: string, hold = false): KeybindAction =>
    hold
      ? {
          toggle: () => ran.push(`${name}:toggle`),
          start: () => ran.push(`${name}:start`),
          stop: () => ran.push(`${name}:stop`),
        }
      : { toggle: () => ran.push(`${name}:toggle`) };

  const actions = Object.fromEntries(
    Object.keys(NO_KEYS).map((key) => [key, action(key, key === 'pushToTalkKey' || key === 'muteKey')]),
  ) as KeybindsArgs['actions'];

  writeSettings({
    ...NO_KEYS,
    soundboardHotkeys: [],
    soundboardGroupHotkeys: {},
    soundboardHotkeysGlobal: true,
    chatEnabled: true,
    soundboardEnabled: true,
    soundboardCustomEnabled: true,
    pttMode: 'hold',
    muteMode: 'toggle',
    deafenMode: 'toggle',
  });
  const args: KeybindsArgs = {
    actions,
    triggerPosition: (position) => ran.push(`position:${position}`),
    toggleGroup: (id) => ran.push(`group:${id}`),
  };

  const view = renderHook((props: KeybindsArgs) => useKeybinds(props), { initialProps: args });
  const fromKey = (id: string, edge: 'press' | 'release'): void => bridge.edge?.({ id, edge });
  return { view, ran, args, fromKey };
}

describe('the dispatch', () => {
  it('runs start and then stop for a hold binding, from a key and from a pad alike', () => {
    const { ran, view, fromKey } = setup();
    fromKey('pushToTalkKey', 'press');
    fromKey('pushToTalkKey', 'release');
    expect(ran).toEqual(['pushToTalkKey:start', 'pushToTalkKey:stop']);

    view.result.current.dispatch('pushToTalkKey', 'press', 'midi');
    view.result.current.dispatch('pushToTalkKey', 'release', 'midi');
    expect(ran).toEqual([
      'pushToTalkKey:start',
      'pushToTalkKey:stop',
      'pushToTalkKey:start',
      'pushToTalkKey:stop',
    ]);
  });

  // Main reports a release for every binding; a toggle has nothing to do with it.
  it('runs toggle on press and nothing on release for a toggle binding', () => {
    const { ran, fromKey } = setup();
    fromKey('muteKey', 'press');
    fromKey('muteKey', 'release');
    expect(ran).toEqual(['muteKey:toggle']);
  });

  it('falls back to toggle for a hold binding with no start of its own', () => {
    const { ran, fromKey } = setup();
    writeSettings({ deafenMode: 'hold' });
    fromKey('deafenKey', 'press');
    fromKey('deafenKey', 'release');
    expect(ran).toEqual(['deafenKey:toggle']);
  });

  // Read at dispatch, so switching Hold/Toggle in Settings needs no render.
  it('reads the hold mode when the edge arrives', () => {
    const { ran, fromKey } = setup();
    writeSettings({ muteMode: 'hold' });
    fromKey('muteKey', 'press');
    fromKey('muteKey', 'release');
    expect(ran).toEqual(['muteKey:start', 'muteKey:stop']);
  });

  it('fires the clip at a position and toggles a group, on the press only', () => {
    const { ran, fromKey } = setup();
    fromKey('position:3', 'press');
    fromKey('position:3', 'release');
    fromKey('group:party', 'press');
    fromKey('group:party', 'release');
    expect(ran).toEqual(['position:3', 'group:party']);
  });

  it('ignores an id nothing claims', () => {
    const { ran, fromKey } = setup();
    fromKey('nonsenseKey', 'press');
    fromKey('position:not-a-number', 'press');
    fromKey('group:', 'press');
    expect(ran).toEqual([]);
  });
});

describe('the keyboard hook', () => {
  it("keeps main's answer about its hook where Settings reads it", async () => {
    window.chickadee.keybinds.set = () => Promise.resolve(true);
    const blocked = renderHook(() => useKeyHookBlocked());
    setup();
    await act(async () => {});
    expect(blocked.result.current).toBe(true);

    act(() => writeKeyHookBlocked(false));
  });
});

describe('the typing guard', () => {
  function focusAnInput(): void {
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
  }

  it('drops a soundboard KEY while the user is typing', () => {
    const { ran, fromKey } = setup();
    focusAnInput();
    fromKey('position:0', 'press');
    fromKey('group:party', 'press');
    expect(ran).toEqual([]);
  });

  // MIDI is not keyboard input: it cannot collide with what is being typed, and
  // a pad going dead mid-message is the bug this asymmetry exists to avoid.
  it('never drops a PAD while the user is typing', () => {
    const { ran, view } = setup();
    focusAnInput();
    view.result.current.dispatch('position:0', 'press', 'midi');
    view.result.current.dispatch('group:party', 'press', 'midi');
    expect(ran).toEqual(['position:0', 'group:party']);
  });

  // Actions have always fired while typing: main's focused path answers them
  // whatever has focus, and a mute key that dies in the chat box is worse.
  it('leaves an action alone while the user is typing', () => {
    const { ran, fromKey } = setup();
    focusAnInput();
    fromKey('muteKey', 'press');
    expect(ran).toEqual(['muteKey:toggle']);
  });
});

describe('the push', () => {
  it('sends the resolved list once, and again only when it actually changes', () => {
    const { view, args } = setup();
    expect(bridge.pushed).toEqual([[]]);

    act(() => writeSettings({ muteKey: 'F5' }));
    expect(bridge.pushed).toEqual([[], [{ id: 'muteKey', key: 'F5', global: true }]]);

    // App re-renders it constantly with nothing changed; keying the push on
    // the list's identity would re-push each time.
    view.rerender({ ...args });
    expect(bridge.pushed).toHaveLength(2);
  });

  it('pushes what the settings bind, gated by the feature each belongs to', () => {
    setup();
    act(() =>
      writeSettings({
        muteKey: 'F5',
        chatPanelKey: 'F6',
        soundboardPanelKey: 'F7',
        chatEnabled: false,
        soundboardHotkeys: ['F1', '', 'F3'],
        soundboardHotkeysGlobal: false,
      }),
    );
    expect(bridge.pushed.at(-1)).toEqual([
      { id: 'muteKey', key: 'F5', global: true },
      { id: 'soundboardPanelKey', key: 'F7', global: true },
      { id: 'position:0', key: 'F1', global: false },
      { id: 'position:2', key: 'F3', global: false },
    ]);

    act(() => writeSettings({ soundboardCustomEnabled: false }));
    expect(bridge.pushed.at(-1)).toEqual([
      { id: 'muteKey', key: 'F5', global: true },
      { id: 'soundboardPanelKey', key: 'F7', global: true },
    ]);
  });

  it('subscribes to main once, however often the bindings change', () => {
    setup();
    const first = bridge.edge;
    act(() => writeSettings({ muteKey: 'F5' }));
    expect(bridge.edge).toBe(first);
  });
});
