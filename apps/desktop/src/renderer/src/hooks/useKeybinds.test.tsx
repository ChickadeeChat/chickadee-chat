// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyBinding, KeybindEdge } from '../../../ipc/channels';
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
        return Promise.resolve();
      },
      onEdge: (cb: (payload: KeybindEdge) => void) => {
        bridge.edge = cb;
        return () => {
          bridge.edge = null;
        };
      },
    },
  } as unknown as typeof window.chickadee;
});

afterEach(() => {
  document.body.innerHTML = '';
});

const NO_KEYS = {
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

/** Every action records what it was asked to do, so one array reads as the whole story. */
function setup(overrides: Partial<KeybindsArgs> = {}) {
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

  const args: KeybindsArgs = {
    sources: {
      keys: NO_KEYS,
      positionKeys: [],
      groupKeys: {},
      soundboardGlobal: true,
      soundboardActive: true,
      chatEnabled: true,
      soundboardEnabled: true,
    },
    actions,
    holdModes: { pushToTalkKey: 'hold', muteKey: 'toggle' },
    triggerPosition: (position) => ran.push(`position:${position}`),
    toggleGroup: (id) => ran.push(`group:${id}`),
    ...overrides,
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
    const { ran, fromKey } = setup({ holdModes: { cameraKey: 'hold' } });
    fromKey('cameraKey', 'press');
    fromKey('cameraKey', 'release');
    expect(ran).toEqual(['cameraKey:toggle']);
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

  // Actions have always fired while typing — main's focused path answers them
  // whatever has focus — and a mute key that dies in the chat box is worse.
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

    view.rerender({ ...args, sources: { ...args.sources, keys: { ...NO_KEYS, muteKey: 'F5' } } });
    expect(bridge.pushed).toEqual([[], [{ id: 'muteKey', key: 'F5', global: true }]]);

    // A fresh object literal carrying the same values is what App hands it on
    // every render; keying the effect on identity would re-push each time.
    view.rerender({ ...args, sources: { ...args.sources, keys: { ...NO_KEYS, muteKey: 'F5' } } });
    expect(bridge.pushed).toHaveLength(2);
  });

  it('subscribes to main once, however often the bindings change', () => {
    const { view, args } = setup();
    const first = bridge.edge;
    view.rerender({ ...args, sources: { ...args.sources, keys: { ...NO_KEYS, muteKey: 'F5' } } });
    expect(bridge.edge).toBe(first);
  });
});
