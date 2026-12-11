// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { renderHook, act, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import type { SoundboardLibrary } from '@chickadee/shared';
import { armMidiLearn, readMidiLearn, resetMidiLearn, subscribeMidiLearn } from '../lib/midiLearn';
import { readSetting, writeSettings } from '../lib/settings';
import { useMidiTriggers } from './useMidiTriggers';

interface MockMidiInput {
  name?: string;
  onmidimessage: ((event: { data: number[] }) => void) | null;
}

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;
const CC = 0xb0;

/** The library main pushes; the hook reads its groups. */
let pushLibrary: (library: SoundboardLibrary) => void = () => {};

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      listLibrary: async () => ({ clips: [], groups: [] }),
      onLibraryChanged: (listener: (library: SoundboardLibrary) => void) => {
        pushLibrary = listener;
        return () => {};
      },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});

describe('useMidiTriggers', () => {
  let mockInput: MockMidiInput;
  let mockAccess: { inputs: Map<string, MockMidiInput>; onstatechange: (() => void) | null };

  beforeEach(() => {
    mockInput = { name: 'Launchpad X', onmidimessage: null };
    const inputsMap = new Map<string, MockMidiInput>();
    inputsMap.set('in-1', mockInput);
    mockAccess = { inputs: inputsMap, onstatechange: null };
    (navigator as unknown as { requestMIDIAccess?: () => Promise<unknown> }).requestMIDIAccess = vi
      .fn()
      .mockResolvedValue(mockAccess);
    resetMidiLearn();
    writeSettings({
      midiEnabled: true,
      keybindMidiNotes: {},
      soundboardMidiNotes: [],
      soundboardGroupMidiNotes: {},
      chatEnabled: true,
      soundboardEnabled: true,
      soundboardCustomEnabled: true,
    });
  });

  afterEach(() => {
    cleanup();
    delete (navigator as unknown as { requestMIDIAccess?: unknown }).requestMIDIAccess;
  });

  /** Renders, waits for the async requestMIDIAccess to settle, and returns the send helper. */
  async function mount() {
    const onPress = vi.fn();
    const onRelease = vi.fn();
    const view = renderHook(() => useMidiTriggers({ onPress, onRelease }));
    await act(async () => {});
    const send = (data: number[]): void => {
      act(() => {
        mockInput.onmidimessage?.({ data });
      });
    };
    return { ...view, send, onPress, onRelease };
  }

  it('fires the bound id on press and again on release', async () => {
    writeSettings({ keybindMidiNotes: { muteKey: 48 } });
    const { send, onPress, onRelease } = await mount();

    send([NOTE_ON, 48, 100]);
    expect(onPress).toHaveBeenCalledWith('muteKey');
    expect(onRelease).not.toHaveBeenCalled();

    send([NOTE_OFF, 48, 0]);
    expect(onRelease).toHaveBeenCalledWith('muteKey');
  });

  // The hold-mode path a foot pedal depends on: controllers that never send
  // note-off use note-on/velocity-0 as the up edge.
  it('reads note-on with velocity 0 as the release', async () => {
    writeSettings({ keybindMidiNotes: { pushToTalkKey: 60 } });
    const { send, onPress, onRelease } = await mount();

    send([NOTE_ON, 60, 127]);
    send([NOTE_ON, 60, 0]);

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledExactlyOnceWith('pushToTalkKey');
  });

  it('ignores a note bound to nothing', async () => {
    writeSettings({ keybindMidiNotes: { muteKey: 48 } });
    const { send, onPress } = await mount();

    send([NOTE_ON, 49, 100]);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('drops the notes of a switched-off feature from the map', async () => {
    writeSettings({ keybindMidiNotes: { chatPanelKey: 50 }, soundboardMidiNotes: [51], chatEnabled: false, soundboardCustomEnabled: false });
    const { send, onPress } = await mount();

    send([NOTE_ON, 50, 100]);
    send([NOTE_ON, 51, 100]);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('binds a learned note to an action, a position or a group, then disarms', async () => {
    writeSettings({ keybindMidiNotes: { muteKey: 48 } });
    const { send, onPress } = await mount();

    act(() => armMidiLearn('deafenKey'));
    send([NOTE_ON, 30, 100]);
    expect(readSetting('keybindMidiNotes')).toEqual({ muteKey: 48, deafenKey: 30 });
    expect(readMidiLearn().learnTarget).toBeNull();

    act(() => armMidiLearn('position:2'));
    send([NOTE_ON, 31, 100]);
    expect((readSetting('soundboardMidiNotes') as (number | null)[])[2]).toBe(31);

    act(() => armMidiLearn('group:g1'));
    send([NOTE_ON, 48, 100]);
    expect(readSetting('soundboardGroupMidiNotes')).toEqual({ g1: 48 });
    // Captured, so the action bound to the same note did not fire.
    expect(onPress).not.toHaveBeenCalled();
  });

  // Lifting off the pad that just bound a note must not rebind whatever is
  // armed next, so only the down edge captures.
  it('ignores a release while learning', async () => {
    const { send } = await mount();
    act(() => armMidiLearn('muteKey'));

    send([NOTE_OFF, 40, 0]);
    expect(readMidiLearn().learnTarget).toBe('muteKey');

    send([NOTE_ON, 40, 90]);
    expect(readSetting('keybindMidiNotes')).toEqual({ muteKey: 40 });
  });

  // Changing bindings or arming a learn must not re-attach the handler, or a
  // pad press lands in the gap while Settings is being edited.
  it('sees new bindings and a learn without re-attaching the message handler', async () => {
    writeSettings({ keybindMidiNotes: { cameraKey: 40 } });
    const { send, onPress } = await mount();
    const attached = mockInput.onmidimessage;

    send([NOTE_ON, 40, 100]);
    expect(onPress).toHaveBeenCalledWith('cameraKey');

    act(() => writeSettings({ keybindMidiNotes: { cameraKey: 41 } }));
    act(() => armMidiLearn('muteKey'));
    await act(async () => {});

    expect(mockInput.onmidimessage).toBe(attached);
    send([NOTE_ON, 41, 100]);
    expect(readSetting('keybindMidiNotes')).toEqual({ cameraKey: 41, muteKey: 41 });
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('opens no device and reports unavailable while disabled', async () => {
    writeSettings({ midiEnabled: false });
    await mount();

    expect(navigator.requestMIDIAccess).not.toHaveBeenCalled();
    expect(readMidiLearn()).toMatchObject({ available: false, devices: [] });
  });

  it('reports the connected port names once access resolves', async () => {
    await mount();
    expect(readMidiLearn()).toMatchObject({ available: true, devices: ['Launchpad X'] });
  });

  it('disarms a learn whose group was deleted', async () => {
    await mount();
    act(() => pushLibrary({ clips: [], groups: [{ id: 'g1', name: 'Drums' }, { id: 'g2', name: 'Horns' }] }));
    act(() => armMidiLearn('group:g1'));

    act(() => pushLibrary({ clips: [], groups: [{ id: 'g1', name: 'Drums' }] }));
    expect(readMidiLearn().learnTarget).toBe('group:g1');

    act(() => pushLibrary({ clips: [], groups: [] }));
    expect(readMidiLearn().learnTarget).toBeNull();
  });

  it('releases a held pedal when its device is unplugged', async () => {
    writeSettings({ keybindMidiNotes: { pushToTalkKey: 60 } });
    const { send, onRelease } = await mount();
    send([NOTE_ON, 60, 127]);

    act(() => {
      mockAccess.inputs.delete('in-1');
      mockAccess.onstatechange?.();
    });
    expect(onRelease).toHaveBeenCalledWith('pushToTalkKey');
  });

  it('releases a held pedal when MIDI is switched off', async () => {
    writeSettings({ keybindMidiNotes: { pushToTalkKey: 60 } });
    const { send, onRelease } = await mount();
    send([NOTE_ON, 60, 127]);

    act(() => writeSettings({ midiEnabled: false }));
    expect(onRelease).toHaveBeenCalledExactlyOnceWith('pushToTalkKey');
  });

  it('drops a release whose press was never dispatched', async () => {
    writeSettings({ keybindMidiNotes: { muteKey: 48 } });
    const { send, onRelease } = await mount();

    send([NOTE_OFF, 48, 0]);
    expect(onRelease).not.toHaveBeenCalled();
  });

  it('does not dispatch the lift off a pad Learn just captured', async () => {
    const { send, onPress, onRelease } = await mount();
    act(() => armMidiLearn('muteKey'));

    send([NOTE_ON, 40, 90]);
    send([NOTE_OFF, 40, 0]);
    expect(readSetting('keybindMidiNotes')).toEqual({ muteKey: 40 });
    expect(onPress).not.toHaveBeenCalled();
    expect(onRelease).not.toHaveBeenCalled();
  });

  it('releases a held pad while Learn is armed without disarming it', async () => {
    writeSettings({ keybindMidiNotes: { pushToTalkKey: 60 } });
    const { send, onRelease } = await mount();
    send([NOTE_ON, 60, 127]);
    act(() => armMidiLearn('muteKey'));

    send([NOTE_OFF, 60, 0]);
    expect(onRelease).toHaveBeenCalledExactlyOnceWith('pushToTalkKey');
    expect(readMidiLearn().learnTarget).toBe('muteKey');
  });

  it('records the last pad press, bound or not, including note 0', async () => {
    const { send } = await mount();
    expect(readMidiLearn().lastPress).toBeNull();

    send([NOTE_ON, 77, 100]);
    expect(readMidiLearn().lastPress).toEqual({ kind: 'note', number: 77 });
    send([NOTE_ON, 0, 100]);
    expect(readMidiLearn().lastPress).toEqual({ kind: 'note', number: 0 });
  });

  it('records a CC press without dispatching it', async () => {
    writeSettings({ keybindMidiNotes: { muteKey: 104 } });
    const { send, onPress } = await mount();

    send([CC, 104, 127]);
    expect(readMidiLearn().lastPress).toEqual({ kind: 'control', number: 104 });
    expect(onPress).not.toHaveBeenCalled();
  });

  it('does not let a CC press bind or disarm Learn', async () => {
    const { send } = await mount();
    act(() => armMidiLearn('muteKey'));

    send([CC, 104, 127]);
    expect(readSetting('keybindMidiNotes')).toEqual({});
    expect(readMidiLearn().learnTarget).toBe('muteKey');
  });

  it('notifies once for a knob sweep on one controller', async () => {
    const { send } = await mount();
    const listener = vi.fn();
    const unsubscribe = subscribeMidiLearn(listener);

    send([CC, 7, 10]);
    send([CC, 7, 20]);
    send([CC, 7, 30]);
    unsubscribe();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('logs the input set once per change', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      await mount();
      const midiLines = (): unknown[][] => info.mock.calls.filter((c) => String(c[0]).startsWith('[midi]'));
      expect(midiLines()).toHaveLength(1);
      expect(midiLines()[0][0]).toMatch(/^\[midi\] 1 input/);

      act(() => mockAccess.onstatechange?.());
      expect(midiLines()).toHaveLength(1);

      act(() => {
        mockAccess.inputs.delete('in-1');
        mockAccess.onstatechange?.();
      });
      expect(midiLines()).toHaveLength(2);
      expect(midiLines()[1][0]).toBe('[midi] 0 inputs');
    } finally {
      info.mockRestore();
    }
  });

  it('detaches every input on unmount', async () => {
    const { unmount } = await mount();
    expect(mockInput.onmidimessage).not.toBeNull();

    unmount();

    expect(mockInput.onmidimessage).toBeNull();
    expect(mockAccess.onstatechange).toBeNull();
  });
});
