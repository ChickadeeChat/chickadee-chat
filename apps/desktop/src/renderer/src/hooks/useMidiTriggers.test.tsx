// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useMidiTriggers, type MidiTriggersArgs } from './useMidiTriggers';

interface MockMidiInput {
  onmidimessage: ((event: { data: number[] }) => void) | null;
}

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;

describe('useMidiTriggers', () => {
  let mockInput: MockMidiInput;
  let mockAccess: { inputs: Map<string, MockMidiInput>; onstatechange: (() => void) | null };

  beforeEach(() => {
    mockInput = { onmidimessage: null };
    const inputsMap = new Map<string, MockMidiInput>();
    inputsMap.set('in-1', mockInput);
    mockAccess = { inputs: inputsMap, onstatechange: null };
    (navigator as unknown as { requestMIDIAccess?: () => Promise<unknown> }).requestMIDIAccess = vi
      .fn()
      .mockResolvedValue(mockAccess);
  });

  afterEach(() => {
    delete (navigator as unknown as { requestMIDIAccess?: unknown }).requestMIDIAccess;
  });

  function baseArgs(overrides: Partial<MidiTriggersArgs> = {}): MidiTriggersArgs {
    return {
      enabled: true,
      bindings: new Map(),
      onPress: vi.fn(),
      onRelease: vi.fn(),
      learnTarget: null,
      onLearned: vi.fn(),
      ...overrides,
    };
  }

  /** Renders, waits for the async requestMIDIAccess to settle, and returns the send helper. */
  async function mount(args: MidiTriggersArgs) {
    const view = renderHook((props: MidiTriggersArgs) => useMidiTriggers(props), { initialProps: args });
    await act(async () => {});
    const send = (data: number[]): void => {
      act(() => {
        mockInput.onmidimessage?.({ data });
      });
    };
    return { ...view, send };
  }

  it('fires the bound id on press and again on release', async () => {
    const onPress = vi.fn();
    const onRelease = vi.fn();
    const { send } = await mount(
      baseArgs({ bindings: new Map([[48, 'muteKey']]), onPress, onRelease }),
    );

    send([NOTE_ON, 48, 100]);
    expect(onPress).toHaveBeenCalledWith('muteKey');
    expect(onRelease).not.toHaveBeenCalled();

    send([NOTE_OFF, 48, 0]);
    expect(onRelease).toHaveBeenCalledWith('muteKey');
  });

  // The hold-mode path a foot pedal depends on: controllers that never send
  // note-off use note-on/velocity-0 as the up edge.
  it('reads note-on with velocity 0 as the release', async () => {
    const onPress = vi.fn();
    const onRelease = vi.fn();
    const { send } = await mount(
      baseArgs({ bindings: new Map([[60, 'pushToTalkKey']]), onPress, onRelease }),
    );

    send([NOTE_ON, 60, 127]);
    send([NOTE_ON, 60, 0]);

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledExactlyOnceWith('pushToTalkKey');
  });

  it('ignores a note bound to nothing', async () => {
    const onPress = vi.fn();
    const { send } = await mount(baseArgs({ bindings: new Map([[48, 'muteKey']]), onPress }));

    send([NOTE_ON, 49, 100]);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('captures for the learn target instead of firing it', async () => {
    const onPress = vi.fn();
    const onLearned = vi.fn();
    const { send } = await mount(
      baseArgs({ bindings: new Map([[48, 'muteKey']]), onPress, learnTarget: 'group:g1', onLearned }),
    );

    send([NOTE_ON, 48, 100]);

    expect(onLearned).toHaveBeenCalledExactlyOnceWith('group:g1', 48);
    expect(onPress).not.toHaveBeenCalled();
  });

  // Lifting off the pad that just bound a note must not rebind whatever is
  // armed next, so only the down edge captures.
  it('ignores a release while learning', async () => {
    const onLearned = vi.fn();
    const { send } = await mount(baseArgs({ learnTarget: 'position:2', onLearned }));

    send([NOTE_OFF, 40, 0]);
    expect(onLearned).not.toHaveBeenCalled();

    send([NOTE_ON, 40, 90]);
    expect(onLearned).toHaveBeenCalledExactlyOnceWith('position:2', 40);
  });

  // The ref pattern: changing bindings or the learn target must not re-attach
  // the handler, or a pad press lands in the gap while Settings is being edited.
  it('sees new props without re-attaching the message handler', async () => {
    const onPress = vi.fn();
    const onLearned = vi.fn();
    const { rerender, send } = await mount(
      baseArgs({ bindings: new Map([[40, 'cameraKey']]), onPress, onLearned }),
    );
    const attached = mockInput.onmidimessage;

    send([NOTE_ON, 40, 100]);
    expect(onPress).toHaveBeenCalledWith('cameraKey');

    rerender(baseArgs({ bindings: new Map([[40, 'cameraKey']]), onPress, learnTarget: 'muteKey', onLearned }));
    await act(async () => {});

    expect(mockInput.onmidimessage).toBe(attached);
    send([NOTE_ON, 40, 100]);
    expect(onLearned).toHaveBeenCalledExactlyOnceWith('muteKey', 40);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('opens no device and reports unavailable while disabled', async () => {
    const { result } = await mount(baseArgs({ enabled: false }));

    expect(navigator.requestMIDIAccess).not.toHaveBeenCalled();
    expect(result.current).toEqual({ available: false, deviceCount: 0 });
  });

  it('reports the connected device count once access resolves', async () => {
    const { result } = await mount(baseArgs());
    expect(result.current).toEqual({ available: true, deviceCount: 1 });
  });

  it('detaches every input on unmount', async () => {
    const { unmount } = await mount(baseArgs());
    expect(mockInput.onmidimessage).not.toBeNull();

    unmount();

    expect(mockInput.onmidimessage).toBeNull();
    expect(mockAccess.onstatechange).toBeNull();
  });
});
