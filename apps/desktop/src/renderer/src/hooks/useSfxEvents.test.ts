// @vitest-environment jsdom
import { renderHook, act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTransmitting, writeTransmitting, writeVoicedTransmit } from '../lib/transmit';
import { useSfxEvents } from './useSfxEvents';

const env = vi.hoisted(() => ({ cues: [] as string[], inputMode: 'voice' as 'voice' | 'ptt', listeners: new Set<() => void>() }));

vi.mock('../lib/sfx', () => ({
  playCue: (cue: string) => {
    env.cues.push(cue);
    return true;
  },
}));

vi.mock('../lib/settings', () => ({
  readSetting: (key: string) => (key === 'inputMode' ? env.inputMode : undefined),
  writeSetting: () => {},
  subscribeSetting: (_key: string, notify: () => void) => {
    env.listeners.add(notify);
    return () => env.listeners.delete(notify);
  },
}));

type Props = Parameters<typeof useSfxEvents>[0];

/** Mounted in a room, past the room-change window, with the mount's own cues dropped. */
function setup({ inputMode = 'voice', ...initial }: Partial<Props> & { inputMode?: 'voice' | 'ptt' } = {}) {
  /** The gate's mute intent, which changes before React renders it. */
  let muted = false;
  const props: Props = {
    currentSpaceId: 'space',
    currentRoomId: 'room',
    micButtonOn: true,
    readMuted: () => muted,
    inRoom: true,
    sharingIds: '',
    spotlightHolderId: null,
    spotlightKind: null,
    ...initial,
  };
  env.inputMode = inputMode;
  const view = renderHook((p: Props) => useSfxEvents(p), { initialProps: props });
  const set = (next: Partial<Props>): void => {
    Object.assign(props, next);
    act(() => view.rerender({ ...props }));
  };
  const wait = (ms: number): void => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };
  wait(2000);
  env.cues.length = 0;

  /** The gate opening or closing the mic. */
  const transmit = (on: boolean): void => act(() => writeTransmitting(on));
  /** A mute that closes an open gate, in the app's order: the gate closes inside the handler, before React renders the intent. */
  const muteWhileOpen = (): void => {
    act(() => {
      muted = true;
      writeTransmitting(false);
    });
    set({ micButtonOn: false });
  };
  /** A mode change that closes an open voice gate: the gate re-derives after the render that carries the mode. */
  const switchToPtt = (): void => {
    env.inputMode = 'ptt';
    act(() => env.listeners.forEach((notify) => notify()));
    transmit(false);
  };

  return { set, wait, transmit, muteWhileOpen, switchToPtt };
}

beforeEach(() => {
  env.cues.length = 0;
  resetTransmitting();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the transmit sound', () => {
  it('plays on the gate opening and closing in a room', () => {
    const { transmit } = setup();
    transmit(true);
    expect(env.cues).toEqual(['transmit-open']);
    transmit(false);
    expect(env.cues).toEqual(['transmit-open', 'transmit-close']);
  });

  it('leaves a mute that closes the gate in voice mode to the mute sound alone', () => {
    const { transmit, muteWhileOpen } = setup();
    transmit(true);
    env.cues.length = 0;

    muteWhileOpen();
    expect(env.cues).toEqual(['mute']);
  });

  // Push-to-talk has no mute sound: the key and the button look the same at this level.
  it('plays the close sound for a push-to-talk mute while the key is held', () => {
    const { transmit, muteWhileOpen } = setup({ inputMode: 'ptt' });
    transmit(true);
    env.cues.length = 0;

    muteWhileOpen();
    expect(env.cues).toEqual(['transmit-close']);
  });

  it('plays the close sound when a mode switch closes the voice gate', () => {
    const { transmit, switchToPtt } = setup();
    transmit(true);
    env.cues.length = 0;

    switchToPtt();
    expect(env.cues).toEqual(['transmit-close']);
  });

  it('is silent for typed speech, and a mic edge during it still cues', () => {
    const { transmit } = setup();
    act(() => writeVoicedTransmit(true));
    act(() => writeVoicedTransmit(false));
    expect(env.cues).toEqual([]);

    act(() => writeVoicedTransmit(true));
    transmit(true);
    expect(env.cues).toEqual(['transmit-open']);
    transmit(false);
    expect(env.cues).toEqual(['transmit-open', 'transmit-close']);
  });

  it('is silent out of a room', () => {
    const { transmit } = setup({ currentRoomId: null, inRoom: false });
    transmit(true);
    transmit(false);
    expect(env.cues).toEqual([]);
  });

  it('is silent for a second after a room change', () => {
    const { set, wait, transmit } = setup();
    set({ currentRoomId: 'other' });
    env.cues.length = 0;

    transmit(true);
    expect(env.cues).toEqual([]);
    wait(1500);
    transmit(false);
    expect(env.cues).toEqual(['transmit-close']);
  });
});

describe('the spotlight sound', () => {
  it('plays only the join sound when the joined room already has a camera on the stage', () => {
    const { set } = setup({ currentRoomId: null, inRoom: false });
    set({ currentRoomId: 'room', inRoom: true });
    // The welcome lands a moment later, carrying the room's existing camera spotlight.
    set({ spotlightHolderId: 'p1', spotlightKind: 'camera' });
    expect(env.cues).toEqual(['join']);
  });

  it('plays no lose sound when leaving a room or switching Spaces with a camera on the stage', () => {
    const { set } = setup({ spotlightHolderId: 'p1', spotlightKind: 'camera' });
    set({ currentRoomId: null, inRoom: false });
    set({ spotlightHolderId: null, spotlightKind: null });
    expect(env.cues).not.toContain('spotlight-lose');

    const other = setup({ spotlightHolderId: 'p1', spotlightKind: 'camera' });
    env.cues.length = 0;
    other.set({ currentSpaceId: 'other', currentRoomId: 'room-2' });
    other.set({ spotlightHolderId: null, spotlightKind: null });
    expect(env.cues).not.toContain('spotlight-lose');
  });

  it('plays claim and lose for a change inside the room we stay in', () => {
    const { set } = setup();
    set({ spotlightHolderId: 'p1', spotlightKind: 'camera' });
    set({ spotlightHolderId: null, spotlightKind: null });
    expect(env.cues).toEqual(['spotlight-claim', 'spotlight-lose']);
  });
});
