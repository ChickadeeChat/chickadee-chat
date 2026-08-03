import { useEffect, useRef, useState } from 'react';
import { parseMidiMessage } from '../lib/midi';

export interface MidiTriggersArgs {
  enabled: boolean;
  /** MIDI note -> trigger position, from useSoundboardHotkeys. */
  midiBindings: Map<number, number>;
  triggerPosition: (position: number) => void;
  /** When set, the next pad press is captured for this position instead of triggering it. */
  learnPosition: number | null;
  onLearned: (position: number, note: number) => void;
}

export interface MidiStatus {
  /** False when the runtime has no Web MIDI at all, or access was refused. */
  available: boolean;
  /** Connected input devices; 0 with `available` true means "works, nothing plugged in". */
  deviceCount: number;
}

/**
 * Web MIDI pad triggers for the soundboard's positions.
 *
 * A far better fit than keyboard bindings for this feature: MIDI is not
 * keyboard input, so it needs no focus handling and no typing guard, works
 * while a game is focused, and cannot collide with anything the OS or another
 * app has bound. Because positions are bound (not clip identities), a pad map
 * survives swapping which categories are Active.
 *
 * Entirely defensive: if the API is missing or access is refused, `available`
 * is false and nothing else in the app changes. Requires 'midi' in the main
 * process's GRANTED_PERMISSIONS — the permission handler is deny-by-default, so
 * without it requestMIDIAccess rejects and the feature silently never works.
 */
export function useMidiTriggers({
  enabled,
  midiBindings,
  triggerPosition,
  learnPosition,
  onLearned,
}: MidiTriggersArgs): MidiStatus {
  const [status, setStatus] = useState<MidiStatus>({ available: false, deviceCount: 0 });

  // Live refs so the message handler never needs re-attaching when a binding
  // or the learn target changes — re-attaching on every keystroke in Settings
  // would drop pad presses mid-edit.
  const bindingsRef = useRef(midiBindings);
  bindingsRef.current = midiBindings;
  const triggerRef = useRef(triggerPosition);
  triggerRef.current = triggerPosition;
  const learnRef = useRef(learnPosition);
  learnRef.current = learnPosition;
  const onLearnedRef = useRef(onLearned);
  onLearnedRef.current = onLearned;

  useEffect(() => {
    if (!enabled) {
      setStatus({ available: false, deviceCount: 0 });
      return;
    }
    const requestAccess = navigator.requestMIDIAccess?.bind(navigator);
    if (!requestAccess) {
      setStatus({ available: false, deviceCount: 0 });
      return;
    }

    let cancelled = false;
    let access: MIDIAccess | null = null;

    const handleMessage = (event: MIDIMessageEvent): void => {
      const parsed = parseMidiMessage(event.data);
      if (!parsed) return;
      const learning = learnRef.current;
      if (learning !== null) {
        onLearnedRef.current(learning, parsed.note);
        return;
      }
      const position = bindingsRef.current.get(parsed.note);
      if (position !== undefined) triggerRef.current(position);
    };

    /** Re-attach to every input; called again on statechange so hot-plug works. */
    const attach = (): void => {
      if (!access || cancelled) return;
      let count = 0;
      access.inputs.forEach((input) => {
        input.onmidimessage = handleMessage;
        count += 1;
      });
      setStatus({ available: true, deviceCount: count });
    };

    void requestAccess({ sysex: false })
      .then((granted) => {
        if (cancelled) return;
        access = granted;
        granted.onstatechange = attach;
        attach();
      })
      .catch(() => {
        if (!cancelled) setStatus({ available: false, deviceCount: 0 });
      });

    return () => {
      cancelled = true;
      if (access) {
        access.onstatechange = null;
        access.inputs.forEach((input) => {
          input.onmidimessage = null;
        });
      }
    };
  }, [enabled]);

  return status;
}
