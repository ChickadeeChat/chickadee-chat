/**
 * Which binding the next pad press binds, and whether a controller is there to
 * press it, plus the last pad note pressed. useMidiTriggers writes the status and
 * reads the target as each message lands; the Learn controls arm it and show both.
 */
export interface MidiLearnState {
  learnTarget: string | null;
  /** False when the runtime has no Web MIDI at all, access was refused, or MIDI is off. */
  available: boolean;
  /** Connected input devices; 0 with `available` true means "works, nothing plugged in". */
  deviceCount: number;
  /** The last pad press's note, bound or not; null until one. */
  lastNote: number | null;
}

const IDLE: MidiLearnState = { learnTarget: null, available: false, deviceCount: 0, lastNote: null };
let state = IDLE;
const listeners = new Set<() => void>();

export function readMidiLearn(): MidiLearnState {
  return state;
}

export function subscribeMidiLearn(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write(patch: Partial<MidiLearnState>): void {
  const next = { ...state, ...patch };
  if (next.learnTarget === state.learnTarget && next.available === state.available && next.deviceCount === state.deviceCount && next.lastNote === state.lastNote) return;
  state = next;
  for (const listener of listeners) listener();
}

/** Arms the binding the next pad press binds; null disarms. */
export function armMidiLearn(id: string | null): void {
  write({ learnTarget: id });
}

export function setMidiStatus(available: boolean, deviceCount: number): void {
  write({ available, deviceCount });
}

export function setMidiLastNote(note: number): void {
  write({ lastNote: note });
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetMidiLearn(): void {
  write(IDLE);
}
