import { CircleAlert } from 'lucide-react';
import { useMidiLearn } from '../../hooks/useMidiLearn';
import { useSetting } from '../../hooks/useSetting';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

/** The one MIDI switch, hosted by both Settings → Keybindings and Settings → Soundboard. */
export function MidiToggle(): React.JSX.Element {
  const midiAvailable = useMidiLearn((m) => m.available);
  const devices = useMidiLearn((m) => m.devices);
  const lastPress = useMidiLearn((m) => m.lastPress);
  const [midiEnabled] = useSetting('midiEnabled');

  const last = !lastPress ? '' : lastPress.kind === 'note' ? ` · last note ${lastPress.number}` : ` · last CC ${lastPress.number}, can't be bound`;
  const midiHint = !midiEnabled
    ? undefined
    : midiAvailable
      ? `${devices.length ? devices.join(', ') : 'No device'} connected${last}.`
      : <><CircleAlert size={12} className="danger-mark" aria-hidden />MIDI is unavailable in this environment.</>;

  return <ToggleRow row={ROWS.midiEnabled} hint={midiHint} />;
}
