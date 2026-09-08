// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useMidiTriggers, type MidiTriggersArgs } from './useMidiTriggers';

interface MockMidiInput {
  onmidimessage: ((event: { data: number[] }) => void) | null;
}

describe('useMidiTriggers', () => {
  let mockInput: MockMidiInput;
  let mockAccess: { inputs: Map<string, MockMidiInput>; onstatechange: (() => void) | null };

  beforeEach(() => {
    mockInput = { onmidimessage: null };
    const inputsMap = new Map<string, MockMidiInput>();
    inputsMap.set('in-1', mockInput);
    mockAccess = {
      inputs: inputsMap,
      onstatechange: null,
    };
    (navigator as unknown as { requestMIDIAccess?: () => Promise<unknown> }).requestMIDIAccess = vi.fn().mockResolvedValue(mockAccess);
  });

  afterEach(() => {
    delete (navigator as unknown as { requestMIDIAccess?: unknown }).requestMIDIAccess;
  });

  it('triggers panel toggle when panelMidiNote matches incoming note', async () => {
    const triggerPanel = vi.fn();
    const args: MidiTriggersArgs = {
      enabled: true,
      midiBindings: new Map(),
      triggerPosition: vi.fn(),
      panelMidiNote: 48,
      triggerPanel,
    };

    const { result, unmount } = renderHook(() => useMidiTriggers(args));

    // Allow promise microtask to attach listeners
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.available).toBe(true);
    expect(mockInput.onmidimessage).toBeTruthy();

    // Send note 48 (note-on with velocity 100)
    act(() => {
      mockInput.onmidimessage?.({ data: [0x90, 48, 100] });
    });

    expect(triggerPanel).toHaveBeenCalledTimes(1);

    // Send non-matching note
    act(() => {
      mockInput.onmidimessage?.({ data: [0x90, 50, 100] });
    });
    expect(triggerPanel).toHaveBeenCalledTimes(1);

    unmount();
  });

  it('captures learned note when learnPanel is true', async () => {
    const onLearnedPanel = vi.fn();
    const triggerPanel = vi.fn();
    const args: MidiTriggersArgs = {
      enabled: true,
      midiBindings: new Map(),
      triggerPosition: vi.fn(),
      panelMidiNote: 48,
      triggerPanel,
      learnPanel: true,
      onLearnedPanel,
    };

    const { unmount } = renderHook(() => useMidiTriggers(args));

    await act(async () => {
      await Promise.resolve();
    });

    // When learning, note 48 should be learned rather than triggering the panel
    act(() => {
      mockInput.onmidimessage?.({ data: [0x90, 48, 100] });
    });

    expect(onLearnedPanel).toHaveBeenCalledWith(48);
    expect(triggerPanel).not.toHaveBeenCalled();

    unmount();
  });

  it('triggers group toggle when group note matches incoming note', async () => {
    const triggerGroup = vi.fn();
    const groupBindings = new Map([[60, 'grp-1']]);
    const args: MidiTriggersArgs = {
      enabled: true,
      midiBindings: new Map(),
      triggerPosition: vi.fn(),
      midiGroupBindings: groupBindings,
      triggerGroup,
    };

    const { unmount } = renderHook(() => useMidiTriggers(args));

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      mockInput.onmidimessage?.({ data: [0x90, 60, 100] });
    });

    expect(triggerGroup).toHaveBeenCalledWith('grp-1');
    unmount();
  });

  it('captures learned note for a group when learnGroup is set', async () => {
    const onLearnedGroup = vi.fn();
    const triggerGroup = vi.fn();
    const args: MidiTriggersArgs = {
      enabled: true,
      midiBindings: new Map(),
      triggerPosition: vi.fn(),
      learnGroup: 'grp-1',
      onLearnedGroup,
      triggerGroup,
    };

    const { unmount } = renderHook(() => useMidiTriggers(args));

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      mockInput.onmidimessage?.({ data: [0x90, 60, 100] });
    });

    expect(onLearnedGroup).toHaveBeenCalledWith('grp-1', 60);
    expect(triggerGroup).not.toHaveBeenCalled();
    unmount();
  });

  it('triggers position and captures learned position note', async () => {
    const triggerPosition = vi.fn();
    const onLearned = vi.fn();
    const midiBindings = new Map([[36, 0]]);

    const initialArgs: MidiTriggersArgs = {
      enabled: true,
      midiBindings,
      triggerPosition,
      onLearned,
    };
    const { rerender, unmount } = renderHook((props: MidiTriggersArgs) => useMidiTriggers(props), {
      initialProps: initialArgs,
    });

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      mockInput.onmidimessage?.({ data: [0x90, 36, 100] });
    });

    expect(triggerPosition).toHaveBeenCalledWith(0);

    // Test position learning
    rerender({
      enabled: true,
      midiBindings,
      triggerPosition,
      learnPosition: 2,
      onLearned,
    });

    act(() => {
      mockInput.onmidimessage?.({ data: [0x90, 40, 100] });
    });

    expect(onLearned).toHaveBeenCalledWith(2, 40);
    unmount();
  });
});
