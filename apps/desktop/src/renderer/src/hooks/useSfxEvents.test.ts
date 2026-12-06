// @vitest-environment jsdom
import { createElement } from 'react';
import { renderHook, render, act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { joinRoom, leaveRoom, resetCurrentRoom } from '../lib/currentRoom';
import { localCaptureFake as capture } from '../lib/localCaptureFake';
import { resetMuted, writeMuted } from '../lib/mute';
import { resetPresence, writePresence } from '../lib/presence';
import { resetTransmitting, writeTransmitting, writeVoicedTransmit } from '../lib/transmit';
import { SfxEvents, useSfxEvents } from './useSfxEvents';

const ROOMS = ['room', 'other', 'room-2'].map((id) => ({ id, label: id, icon: 'i' }));
const env = vi.hoisted(() => ({
  cues: [] as string[],
  settings: { inputMode: 'voice', activeSpaceId: 'space', startMuted: false, spaces: [] } as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

vi.mock('../lib/sfx', () => ({
  playCue: (cue: string) => {
    env.cues.push(cue);
    return true;
  },
}));

vi.mock('../lib/settings', () => ({
  readSetting: (key: string) => env.settings[key],
  writeSetting: () => {},
  subscribeSetting: (_key: string, notify: () => void) => {
    env.listeners.add(notify);
    return () => env.listeners.delete(notify);
  },
  onSettingChange: () => () => {},
  store: { getUserId: () => 'me' },
}));

vi.mock('../lib/localCapture', async () => (await import('../lib/localCaptureFake')).localCaptureFake);

interface Props {
  currentSpaceId: string;
  currentRoomId: string | null;
  micButtonOn: boolean;
  spotlightHolderId: string | null;
  spotlightKind: 'screen' | 'camera' | null;
}

/** Mounted in a room, past the room-change window, with the mount's own cues dropped. */
function setup({ inputMode = 'voice', ...initial }: Partial<Props> & { inputMode?: 'voice' | 'ptt' } = {}) {
  // A second setup in one test replaces the first mount: the stores are shared.
  cleanup();
  const props: Props = {
    currentSpaceId: 'space',
    currentRoomId: 'room',
    micButtonOn: true,
    spotlightHolderId: null,
    spotlightKind: null,
    ...initial,
  };
  env.settings.inputMode = inputMode;
  env.settings.activeSpaceId = props.currentSpaceId;
  resetCurrentRoom();
  if (props.currentRoomId) joinRoom(props.currentRoomId);
  resetMuted();
  resetPresence();
  const writeSpotlight = (): void =>
    writePresence((s) => ({ ...s, spotlightHolderId: props.spotlightHolderId, spotlightKind: props.spotlightKind }));
  writeSpotlight();
  renderHook(() => useSfxEvents());
  const set = (next: Partial<Props>): void => {
    Object.assign(props, next);
    act(() => {
      if ('currentSpaceId' in next) {
        env.settings.activeSpaceId = props.currentSpaceId;
        env.listeners.forEach((notify) => notify());
      }
      if ('currentRoomId' in next) {
        if (props.currentRoomId) joinRoom(props.currentRoomId);
        else leaveRoom();
      }
      if ('micButtonOn' in next) writeMuted(!props.micButtonOn);
      if ('spotlightHolderId' in next || 'spotlightKind' in next) writeSpotlight();
    });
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
      writeMuted(true);
      writeTransmitting(false);
    });
  };
  /** A mode change that closes an open voice gate: the gate re-derives after the render that carries the mode. */
  const switchToPtt = (): void => {
    env.settings.inputMode = 'ptt';
    act(() => env.listeners.forEach((notify) => notify()));
    transmit(false);
  };

  return { set, wait, transmit, muteWhileOpen, switchToPtt };
}

beforeEach(() => {
  env.cues.length = 0;
  env.settings.spaces = ['space', 'other'].map((id) => ({ id, name: id, rooms: ROOMS }));
  capture.reset();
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
    const { transmit } = setup({ currentRoomId: null });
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
    const { set } = setup({ currentRoomId: null });
    set({ currentRoomId: 'room' });
    // The welcome lands a moment later, carrying the room's existing camera spotlight.
    set({ spotlightHolderId: 'p1', spotlightKind: 'camera' });
    expect(env.cues).toEqual(['join']);
  });

  it('plays no lose sound when leaving a room or switching Spaces with a camera on the stage', () => {
    const { set } = setup({ spotlightHolderId: 'p1', spotlightKind: 'camera' });
    set({ currentRoomId: null });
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

describe('the SfxEvents leaf', () => {
  it('renders nothing and plays the join sound for a room joined past the settle window', () => {
    resetCurrentRoom();
    resetPresence();
    resetMuted();
    const { container } = render(createElement(SfxEvents));
    expect(container.innerHTML).toBe('');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    env.cues.length = 0;
    act(() => void joinRoom('room'));
    expect(env.cues).toEqual(['join']);
  });
});
