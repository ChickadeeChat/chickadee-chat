import { useEffect, useRef, useState } from 'react';
import { parseMidiMessage } from '../lib/midi';

export interface MidiTriggersArgs {
  enabled: boolean;
  /** MIDI note -> binding id, from `resolveNoteBindings`. */
  bindings: Map<number, string>;
  onPress: (id: string) => void;
  onRelease: (id: string) => void;
  /** When set, the next pad PRESS is captured for this binding instead of firing it. */
  learnTarget: string | null;
  onLearned: (id: string, note: number) => void;
}

export interface MidiStatus {
  /** False when the runtime has no Web MIDI at all, or access was refused. */
  available: boolean;
  /** Connected input devices; 0 with `available` true means "works, nothing plugged in". */
  deviceCount: number;
}

/**
 * MIDI is not keyboard input, so it needs no focus handling and no typing guard,
 * works while a game is focused, and cannot collide with anything the OS has
 * bound.
 *
 * ONE note -> id map covers every binding family. This used to take a set of
 * props per family — positions, groups, the soundboard panel — which meant each
 * new kind of binding cost four more props, four more refs and another arm in an
 * ordered `if` chain. Resolving to an id upstream means a new binding kind costs
 * nothing here at all.
 *
 * Requires 'midiSysex' in main's GRANTED_PERMISSIONS — Chromium asks for that
 * string even at { sysex: false }. The handler is deny-by-default, so without it
 * requestMIDIAccess rejects and the feature silently never works.
 */
export function useMidiTriggers({
  enabled,
  bindings,
  onPress,
  onRelease,
  learnTarget,
  onLearned,
}: MidiTriggersArgs): MidiStatus {
  const [status, setStatus] = useState<MidiStatus>({ available: false, deviceCount: 0 });

  // Live refs so the message handler never needs re-attaching when a binding
  // or the learn target changes — re-attaching on every keystroke in Settings
  // would drop pad presses mid-edit.
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const releaseRef = useRef(onRelease);
  releaseRef.current = onRelease;
  const learnRef = useRef(learnTarget);
  learnRef.current = learnTarget;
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
        // Capture on the DOWN edge only, so lifting off the pad that just bound
        // a note cannot immediately rebind whatever is armed next.
        if (parsed.type === 'press') onLearnedRef.current(learning, parsed.note);
        return;
      }
      const id = bindingsRef.current.get(parsed.note);
      if (id === undefined) return;
      if (parsed.type === 'press') pressRef.current(id);
      else releaseRef.current(id);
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
