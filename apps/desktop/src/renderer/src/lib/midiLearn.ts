import { createModuleStore, sameFields } from './moduleStore';

/**
 * Which binding the next pad press binds, and whether a controller is there to
 * press it, plus the last pad or button press. useMidiTriggers writes the status and
 * reads the target as each message lands; the Learn controls arm it and show both.
 */
export interface MidiPress {
  kind: 'note' | 'control';
  number: number;
}

export interface MidiLearnState {
  learnTarget: string | null;
  /** False when the runtime has no Web MIDI at all, access was refused, or MIDI is off. */
  available: boolean;
  /** Connected input port names; empty with `available` true means "works, nothing plugged in". */
  devices: readonly string[];
  /** The last pad or button press, bound or not; null until one. */
  lastPress: MidiPress | null;
}

const NO_DEVICES: readonly string[] = [];
const IDLE: MidiLearnState = { learnTarget: null, available: false, devices: NO_DEVICES, lastPress: null };
const state = createModuleStore(IDLE, sameFields);

export const readMidiLearn = state.read;

export const subscribeMidiLearn = state.subscribe;

function write(patch: Partial<MidiLearnState>): void {
  state.write({ ...state.read(), ...patch });
}

/** Arms the binding the next pad press binds; null disarms. */
export function armMidiLearn(id: string | null): void {
  write({ learnTarget: id });
}

export function setMidiStatus(available: boolean, devices: readonly string[] = NO_DEVICES): void {
  write({ available, devices });
}

export function setMidiLastPress(kind: MidiPress['kind'], number: number): void {
  // A knob sweep repeats one controller many times a second, so only a new one notifies.
  const last = state.read().lastPress;
  if (last?.kind === kind && last.number === number) return;
  write({ lastPress: { kind, number } });
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetMidiLearn(): void {
  write(IDLE);
}
