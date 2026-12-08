// @vitest-environment jsdom
import { useCallback } from 'react';
import { renderHook, act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMicLevel, setMicAnalyser } from '../lib/micLevel';
import { localCaptureFake as capture } from '../lib/localCaptureFake';
import { readTransmitting, resetTransmitting, writeTransmitting } from '../lib/transmit';
import { readDeafened, resetDeafened } from '../lib/deafen';
import { readMicOff, resetMuted } from '../lib/mute';
import { joinRoom, leaveRoom, resetCurrentRoom } from '../lib/currentRoom';
import { readToasts, resetToasts } from '../lib/toasts';
import { MUTED_TALK_MS, useVoiceGate } from './useVoiceGate';

/**
 * The invariants that used to exist only as comments spread across App: mute is
 * the master switch, the release hangover must not outlive the intent that
 * ended it, and a mode change re-derives rather than being pushed.
 *
 * The mic stub mirrors `setMicEnabled` in lib/localCapture.ts exactly: `setMicEnabled` no-ops on an
 * unchanged value, only records one made with no stream, and a mic acquired
 * later starts in what it recorded, because a test that reported those as
 * edges would show gate churn the app never has.
 */

const env = vi.hoisted(() => {
  /** joinRoom refuses a room the active Space lacks. */
  const space = { spaces: [{ id: 's', name: 'S', rooms: ['a', 'b'].map((id) => ({ id, label: id, icon: 'i' })) }], activeSpaceId: 's' };
  return { space, settings: { startMuted: false, startDeafened: false, mutedTalkWarning: true, ...space } as Record<string, unknown>, cues: [] as string[] };
});

vi.mock('../lib/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/settings')>()),
  readSetting: (key: string) => env.settings[key],
  writeSetting: (key: string, value: unknown) => {
    env.settings[key] = value;
  },
  subscribeSetting: () => () => {},
}));

vi.mock('../lib/localCapture', async () => (await import('../lib/localCaptureFake')).localCaptureFake);

vi.mock('../lib/sfx', () => ({
  playCue: (cue: string) => {
    env.cues.push(cue);
    return true;
  },
}));

const TICK = 20;
const VAD_RELEASE_MS = 40;
const PTT_RELEASE_MS = 100;

/** inputMode and pttReleaseMs are settings the gate reads; the harness stores them before each render. */
interface Props {
  inputMode: 'voice' | 'ptt';
  hasStream: boolean;
  pttReleaseMs: number;
}

const store = (p: Props): void => {
  Object.assign(env.settings, { inputMode: p.inputMode, pttReleaseMs: p.pttReleaseMs, vadThreshold: 0.25, vadReleaseMs: VAD_RELEASE_MS });
};

function setup(initial: Partial<Props> & { inRoom?: boolean } = {}) {
  /** Every change the gate asked of the mic, in order. */
  const micCalls: boolean[] = [];
  /** Every mirror it set, as `type:value`. */
  const sent: string[] = [];
  let level = 0;
  const analyserNode = {
    fftSize: 8,
    getByteTimeDomainData: (out: Uint8Array) => out.fill(Math.round(128 + level * 128)),
  } as unknown as AnalyserNode;

  setMicAnalyser(analyserNode);

  const props: Props = {
    inputMode: 'voice',
    hasStream: true,
    pttReleaseMs: PTT_RELEASE_MS,
    ...initial,
  };
  /** `micEnabled` in lib/localCapture.ts. */
  const mic = { enabled: true };
  // Stable across renders, as a real MediaStream is.
  const stream = {} as MediaStream;
  capture.setMicEnabled.mockImplementation((on: boolean) => {
    if (mic.enabled === on) return;
    mic.enabled = on;
    if (!capture.readLocalCapture().mic) return;
    micCalls.push(on);
    writeTransmitting(on);
  });
  capture.set({ mic: props.hasStream ? stream : null });
  let renders = 0;
  // A mic acquired before mount is handed over as lib/localCapture.ts hands it over.
  if (props.hasStream) writeTransmitting(mic.enabled);
  store(props);
  if (initial.inRoom !== false) joinRoom('a');

  const view = renderHook(
    () => {
      renders += 1;
      const setMirror = useCallback((type: string, payload: { muted?: boolean; speaking?: boolean; deafened?: boolean }) => {
        sent.push(`${type}:${payload.muted ?? payload.speaking ?? payload.deafened}`);
      }, []);

      return useVoiceGate({
        setMirror: setMirror as never,
      });
    },
    { initialProps: props },
  );

  const rerender = (next: Partial<Props> & { inRoom?: boolean }): void => {
    if (next.inRoom !== undefined) act(() => (next.inRoom ? void joinRoom('a') : leaveRoom()));
    delete next.inRoom;
    const acquired = next.hasStream === true && !props.hasStream;
    const released = next.hasStream === false && props.hasStream;
    Object.assign(props, next);
    store(props);
    act(() => {
      if (acquired) writeTransmitting(mic.enabled);
      if (released) writeTransmitting(false);
      capture.set({ mic: props.hasStream ? stream : null });
      view.rerender({ ...props });
    });
  };
  const run = (ms: number): void => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };
  /** Cross the voice-activation threshold for long enough to open its gate. */
  const speak = (): void => {
    level = 0.5;
    run(TICK * 3);
  };
  const hush = (): void => {
    level = 0;
    run(VAD_RELEASE_MS + TICK * 3);
  };
  const gate = () => view.result.current;
  const taken = (): boolean[] => micCalls.splice(0, micCalls.length);
  const takenSent = (): string[] => sent.splice(0, sent.length);

  /** Drop what mounting produced, so a test reads as deltas from a settled gate. */
  const settle = (): void => {
    micCalls.length = 0;
    sent.length = 0;
    env.cues.length = 0;
  };

  return { view, gate, rerender, run, speak, hush, taken, takenSent, settle, micCalls, sent, renders: () => renders };
}

beforeEach(() => {
  capture.reset();
  env.settings = { startMuted: false, startDeafened: false, mutedTalkWarning: true, ...env.space };
  env.cues.length = 0;
  resetTransmitting();
  resetDeafened();
  resetMuted();
  resetCurrentRoom();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] });
});

afterEach(() => {
  cleanup();
  resetMicLevel();
  vi.useRealTimers();
});

describe('mute as the master switch', () => {
  it('opens nothing on a push-to-talk press while muted, and says so', () => {
    const { gate, rerender, taken, settle } = setup({ inputMode: 'ptt' });
    settle();
    act(() => gate().toggleMute());
    taken();
    env.cues.length = 0;

    act(() => gate().actions.pushToTalkKey.start?.());
    expect(taken()).toEqual([]);
    expect(env.cues).toEqual(['ptt-blocked']);

    act(() => gate().actions.pushToTalkKey.toggle());
    expect(taken()).toEqual([]);
    expect(env.cues).toEqual(['ptt-blocked', 'ptt-blocked']);
    rerender({});
  });

  it('cuts transmission the moment it is muted', () => {
    const { gate, taken, speak, settle } = setup();
    settle();
    speak();
    expect(taken()).toEqual([true]);

    act(() => gate().toggleMute());
    expect(taken()).toEqual([false]);
  });

  it('does not reopen on unmute until something asks again', () => {
    const { gate, taken, speak, hush, settle } = setup();
    settle();
    speak();
    taken();
    act(() => gate().toggleMute());
    taken();

    act(() => gate().toggleMute());
    expect(taken()).toEqual([]);

    // The voice gate restarts closed when it goes active again, so it takes
    // real speech to reopen: unmuting mid-sentence must not transmit the rest.
    speak();
    expect(taken()).toEqual([true]);
    hush();
    expect(taken()).toEqual([false]);
  });

  it('drops a latched push-to-talk when muted, so unmuting does not resume it', () => {
    const { gate, taken, settle } = setup({ inputMode: 'ptt' });
    settle();
    act(() => gate().actions.pushToTalkKey.toggle());
    expect(taken()).toEqual([true]);

    act(() => gate().toggleMute());
    expect(taken()).toEqual([false]);
    act(() => gate().toggleMute());
    expect(taken()).toEqual([]);
  });
});

describe('deafen mutes too', () => {
  it('cuts transmission and drops a latched push-to-talk', () => {
    const { gate, taken, settle } = setup({ inputMode: 'ptt' });
    settle();
    act(() => gate().actions.pushToTalkKey.toggle());
    expect(taken()).toEqual([true]);

    act(() => gate().toggleDeafen());
    expect(taken()).toEqual([false]);
    act(() => gate().toggleDeafen());
    expect(taken()).toEqual([]);
  });

  it('reopens nothing on undeafen until something asks again', () => {
    const { gate, taken, speak, hush, settle } = setup();
    settle();
    speak();
    expect(taken()).toEqual([true]);
    act(() => gate().toggleDeafen());
    expect(taken()).toEqual([false]);

    act(() => gate().toggleDeafen());
    expect(taken()).toEqual([]);
    speak();
    expect(taken()).toEqual([true]);
    hush();
    expect(taken()).toEqual([false]);
  });

  it('opens nothing on a push-to-talk press while deafened, and says so', () => {
    const { gate, taken, settle } = setup({ inputMode: 'ptt' });
    settle();
    act(() => gate().toggleDeafen());
    taken();
    env.cues.length = 0;

    act(() => gate().actions.pushToTalkKey.start?.());
    expect(taken()).toEqual([]);
    expect(env.cues).toEqual(['ptt-blocked']);
  });

  it('leaves a muted mic muted after deafen and undeafen', () => {
    const { gate, settle } = setup();
    settle();
    act(() => gate().toggleMute());
    act(() => gate().toggleDeafen());
    act(() => gate().toggleDeafen());
    expect(readDeafened()).toBe(false);
    expect(readMicOff()).toBe(true);
  });

  it('undeafens on a mute press while deafened and unmuted, under the undeafen cue alone', () => {
    const { gate, settle } = setup();
    settle();
    act(() => gate().toggleDeafen());
    env.cues.length = 0;

    act(() => gate().toggleMute());
    expect(readDeafened()).toBe(false);
    expect(readMicOff()).toBe(false);
    expect(env.cues).toEqual(['undeafen']);
  });

  it('undeafens and unmutes on a mute press while deafened and muted', () => {
    const { gate, settle } = setup();
    settle();
    act(() => gate().toggleMute());
    act(() => gate().toggleDeafen());

    act(() => gate().toggleMute());
    expect(readDeafened()).toBe(false);
    expect(readMicOff()).toBe(false);
  });

  it('carries muted-or-deafened on the mic-state mirror', () => {
    const { gate, takenSent, settle } = setup();
    settle();
    act(() => gate().toggleDeafen());
    expect(takenSent()).toContain('mic-state:true');
    act(() => gate().toggleDeafen());
    expect(takenSent()).toContain('mic-state:false');
  });
});

describe('talking into a muted mic', () => {
  beforeEach(() => resetToasts());
  const muted = () => {
    const made = setup();
    made.settle();
    act(() => made.gate().toggleMute());
    made.taken();
    env.cues.length = 0;
    return made;
  };
  const toasts = (): string[] => readToasts().map((t) => t.text);

  it('says so once per mute, and opens nothing', () => {
    const { gate, speak, hush, run, taken } = muted();
    speak();
    run(MUTED_TALK_MS);
    expect(env.cues).toEqual(['ptt-blocked']);
    expect(toasts()).toEqual(["You're muted"]);
    expect(taken()).toEqual([]);

    hush();
    speak();
    run(MUTED_TALK_MS);
    expect(env.cues).toEqual(['ptt-blocked']);

    hush();
    act(() => gate().toggleMute());
    act(() => gate().toggleMute());
    speak();
    run(MUTED_TALK_MS);
    expect(env.cues).toEqual(['ptt-blocked', 'ptt-blocked']);
  });

  it('says so again in the next room while still muted', () => {
    const { speak, hush, run, rerender } = muted();
    speak();
    run(MUTED_TALK_MS);
    hush();
    rerender({ inRoom: false, hasStream: false });
    rerender({ inRoom: true, hasStream: true });
    speak();
    run(MUTED_TALK_MS);
    expect(env.cues).toEqual(['ptt-blocked', 'ptt-blocked']);
  });

  it('says so again after a switch straight to another room while still muted', () => {
    const { speak, hush, run } = muted();
    speak();
    run(MUTED_TALK_MS);
    hush();
    act(() => void joinRoom('b'));
    speak();
    run(MUTED_TALK_MS);
    expect(env.cues).toEqual(['ptt-blocked', 'ptt-blocked']);
  });

  it('stays quiet with the warning turned off', () => {
    env.settings.mutedTalkWarning = false;
    const { speak, run } = muted();
    speak();
    run(MUTED_TALK_MS);
    expect(env.cues).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it('lets a short sound pass', () => {
    const { speak, hush, run } = muted();
    speak();
    hush();
    run(MUTED_TALK_MS);
    expect(env.cues).toEqual([]);
  });

  it('says nothing once unmuted or deafened mid-sentence', () => {
    for (const end of ['toggleMute', 'toggleDeafen'] as const) {
      const { gate, speak, run } = muted();
      speak();
      run(MUTED_TALK_MS / 2);
      act(() => gate()[end]());
      env.cues.length = 0;
      run(MUTED_TALK_MS);
      expect(env.cues, end).toEqual([]);
      cleanup();
      resetDeafened();
      resetMuted();
    }
  });

  describe('as an OS toast', () => {
    const show = vi.fn();
    const close = vi.fn();
    let press: ((id: string, action: unknown) => void) | null = null;
    let focus: { mockRestore: () => void; mockReturnValue: (v: boolean) => void };
    beforeEach(() => {
      show.mockClear();
      close.mockClear();
      press = null;
      window.chickadee = {
        notifications: { show, close, onAction: (fn: typeof press) => { press = fn; return () => { press = null; }; } },
      } as unknown as typeof window.chickadee;
      env.settings.notifyMutedTalk = true;
      focus = vi.spyOn(document, 'hasFocus');
      focus.mockReturnValue(false);
    });
    afterEach(() => {
      focus.mockRestore();
      delete (window as { chickadee?: unknown }).chickadee;
    });

    it('raises one, silent beside the cue, with Unmute, while unfocused', () => {
      const { speak, run } = muted();
      speak();
      run(MUTED_TALK_MS);
      expect(env.cues).toEqual(['ptt-blocked']);
      expect(show.mock.calls).toEqual([[{ title: "You're muted", body: 'Nobody heard that.', id: 'muted-talk', actions: ['Unmute'], silent: true }]]);
    });

    it('raises none while the window is focused', () => {
      focus.mockReturnValue(true);
      const { speak, run } = muted();
      speak();
      run(MUTED_TALK_MS);
      expect(env.cues).toEqual(['ptt-blocked']);
      expect(show).not.toHaveBeenCalled();
    });

    it('raises none unless opted in', () => {
      env.settings.notifyMutedTalk = false;
      const { speak, run } = muted();
      speak();
      run(MUTED_TALK_MS);
      expect(show).not.toHaveBeenCalled();
    });

    it('runs alone with the warning off, keeping Windows\' sound', () => {
      env.settings.mutedTalkWarning = false;
      const { speak, run } = muted();
      speak();
      run(MUTED_TALK_MS);
      expect(env.cues).toEqual([]);
      expect(toasts()).toEqual([]);
      expect(show.mock.calls).toEqual([[expect.objectContaining({ id: 'muted-talk', silent: false })]]);
    });

    it('unmutes from its button only, and is withdrawn once unmuted', () => {
      const { speak, run } = muted();
      speak();
      run(MUTED_TALK_MS);
      act(() => press!('muted-talk', 'click'));
      act(() => press!('other', 0));
      expect(readMicOff()).toBe(true);
      expect(close).not.toHaveBeenCalled();

      act(() => press!('muted-talk', 0));
      expect(readMicOff()).toBe(false);
      expect(close).toHaveBeenCalledWith('muted-talk');
    });
  });
});

describe('the tray clicks', () => {
  afterEach(() => {
    delete (window as { chickadee?: unknown }).chickadee;
  });

  it('toggle the mute and the deafen', () => {
    let tray: { mute?: () => void; deafen?: () => void } = {};
    window.chickadee = {
      notifications: { onAction: () => () => {} },
      onTrayMute: (fn: () => void) => ((tray.mute = fn), () => (tray.mute = undefined)),
      onTrayDeafen: (fn: () => void) => ((tray.deafen = fn), () => (tray.deafen = undefined)),
    } as unknown as typeof window.chickadee;
    setup();
    act(() => tray.deafen!());
    expect(readDeafened()).toBe(true);
    act(() => tray.deafen!());
    expect(readDeafened()).toBe(false);
    act(() => tray.mute!());
    expect(readMicOff()).toBe(true);
    act(() => tray.mute!());
    expect(readMicOff()).toBe(false);
  });
});

describe('the release hangover', () => {
  it('holds the mic open after the key comes up, then closes', () => {
    const { gate, taken, run, settle } = setup({ inputMode: 'ptt' });
    settle();
    act(() => gate().actions.pushToTalkKey.start?.());
    expect(taken()).toEqual([true]);

    act(() => gate().actions.pushToTalkKey.stop?.());
    run(PTT_RELEASE_MS - TICK);
    expect(taken()).toEqual([]);

    run(TICK * 2);
    expect(taken()).toEqual([false]);
  });

  it('closes at once when there is no hangover configured', () => {
    const { gate, taken, run, settle } = setup({ inputMode: 'ptt', pttReleaseMs: 0 });
    settle();
    act(() => gate().actions.pushToTalkKey.start?.());
    act(() => gate().actions.pushToTalkKey.stop?.());
    expect(taken()).toEqual([true, false]);
    run(500);
    expect(taken()).toEqual([]);
  });

  // The timer from the FIRST release must not close the mic partway through the
  // second one's window. Arming is what cancels it.
  it('gives the second release its own full window', () => {
    const { gate, taken, run, settle } = setup({ inputMode: 'ptt' });
    settle();
    act(() => gate().actions.pushToTalkKey.start?.());
    act(() => gate().actions.pushToTalkKey.stop?.());
    run(PTT_RELEASE_MS / 2);
    act(() => gate().actions.pushToTalkKey.start?.());
    act(() => gate().actions.pushToTalkKey.stop?.());
    expect(taken()).toEqual([true]);

    run(PTT_RELEASE_MS / 2 + TICK);
    expect(taken()).toEqual([]);
    run(PTT_RELEASE_MS);
    expect(taken()).toEqual([false]);
  });

  it('is overruled by a mute, and its timer changes nothing afterwards', () => {
    const { gate, taken, run, settle } = setup({ inputMode: 'ptt' });
    settle();
    act(() => gate().actions.pushToTalkKey.start?.());
    act(() => gate().actions.pushToTalkKey.stop?.());
    act(() => gate().toggleMute());
    expect(taken()).toEqual([true, false]);

    run(PTT_RELEASE_MS * 3);
    expect(taken()).toEqual([]);
  });
});

describe('switching mode', () => {
  it('closes an open voice gate on the way to push-to-talk', () => {
    const { rerender, taken, speak, settle } = setup();
    settle();
    speak();
    expect(taken()).toEqual([true]);

    rerender({ inputMode: 'ptt' });
    expect(taken()).toEqual([false]);
  });

  it('comes back to voice closed, whatever the gate was before', () => {
    const { gate, rerender, taken, speak, settle } = setup();
    settle();
    speak();
    taken();
    rerender({ inputMode: 'ptt' });
    taken();

    rerender({ inputMode: 'voice' });
    expect(taken()).toEqual([]);
    act(() => gate());
    speak();
    expect(taken()).toEqual([true]);
  });
});

describe('the stream arriving', () => {
  // The gate decides before any mic exists, and the mic acquired at join starts
  // in that decision: nothing goes out before the gate would let it.
  it('hands a started-muted client its mic closed', () => {
    env.settings = { startMuted: true, startDeafened: false, mutedTalkWarning: true, ...env.space };
    resetMuted();
    const { rerender, taken } = setup({ hasStream: false, inRoom: false });
    expect(readMicOff()).toBe(true);

    rerender({ hasStream: true, inRoom: true });
    expect(taken()).toEqual([]);
    expect(readTransmitting()).toBe(false);
  });

  it('sends no speaking flash when a mic is acquired in a room', () => {
    const { rerender, takenSent, settle } = setup({ hasStream: false });
    settle();

    rerender({ hasStream: true });
    expect(takenSent()).toEqual([]);
  });

  // The VAD reports nothing when it stops, so its last state would otherwise
  // open the next join's mic before the VAD restarts.
  it('forgets a voice gate left open by leaving the room', () => {
    const { rerender, speak, taken, takenSent, settle } = setup();
    settle();
    speak();
    expect(taken()).toEqual([true]);

    rerender({ inRoom: false, hasStream: false });
    takenSent();
    rerender({ inRoom: true, hasStream: true });
    expect(takenSent()).toEqual([]);
  });
});

describe('the mirrors', () => {
  it('sends muted-or-deafened, and never on a voice-gate edge', () => {
    const { takenSent, speak, hush, gate } = setup();
    expect(takenSent()).toEqual(['mic-state:false', 'speaking-state:false', 'deafen-state:false']);

    speak();
    expect(takenSent()).toEqual(['speaking-state:true']);
    hush();
    expect(takenSent()).toEqual(['speaking-state:false']);

    act(() => gate().toggleMute());
    expect(takenSent()).toEqual(['mic-state:true']);
  });

  it('is not transmitting, and says so, while there is no mic stream', () => {
    const { sent } = setup({ hasStream: false, inRoom: false });
    expect(readTransmitting()).toBe(false);
    expect(sent.filter((s) => s.startsWith('speaking-state'))).toEqual(['speaking-state:false']);
  });

  it('announces deafen once per toggle', () => {
    const { gate, takenSent, settle } = setup();
    settle();

    act(() => gate().toggleDeafen());
    expect(readDeafened()).toBe(true);
    expect(readDeafened()).toBe(true);
    expect(takenSent()).toEqual(['mic-state:true', 'deafen-state:true']);
    expect(env.cues.at(-1)).toBe('deafen');

    act(() => gate().toggleDeafen());
    expect(takenSent()).toEqual(['mic-state:false', 'deafen-state:false']);
    expect(env.cues.at(-1)).toBe('undeafen');
  });

  it('offers deafen as a hold binding that only ever moves one way per edge', () => {
    const { gate, takenSent, settle } = setup();
    settle();

    act(() => gate().actions.deafenKey.start?.());
    act(() => gate().actions.deafenKey.start?.());
    expect(readDeafened()).toBe(true);
    expect(takenSent()).toEqual(['mic-state:true', 'deafen-state:true']);

    act(() => gate().actions.deafenKey.stop?.());
    act(() => gate().actions.deafenKey.stop?.());
    expect(readDeafened()).toBe(false);
    expect(takenSent()).toEqual(['mic-state:false', 'deafen-state:false']);
  });

  it('restores the mute and deafen from before a hold-mode press when it is released', () => {
    const { gate, settle } = setup();
    settle();
    act(() => gate().toggleMute());
    act(() => gate().toggleDeafen());

    act(() => gate().actions.muteKey.start?.());
    act(() => gate().actions.muteKey.stop?.());
    act(() => gate().actions.deafenKey.start?.());
    act(() => gate().actions.deafenKey.stop?.());
    expect(readMicOff()).toBe(true);
    expect(readDeafened()).toBe(true);
  });
});

// Its host is App: a voice-gate edge must reach the mic and the mirror without a render.
it('does not re-render its host on a voice-activation edge', () => {
  const { speak, hush, renders, taken, settle } = setup();
  settle();
  const before = renders();

  speak();
  hush();
  expect(taken()).toEqual([true, false]);
  expect(renders()).toBe(before);
});
