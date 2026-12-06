import { CircleAlert } from 'lucide-react';
import { useMidiLearn } from '../../hooks/useMidiLearn';
import { useSetting } from '../../hooks/useSetting';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

/** The one MIDI switch, hosted by both Settings → Keybindings and Settings → Soundboard. */
export function MidiToggle(): React.JSX.Element {
  const midiAvailable = useMidiLearn((m) => m.available);
  const midiDeviceCount = useMidiLearn((m) => m.deviceCount);
  const lastNote = useMidiLearn((m) => m.lastNote);
  const [midiEnabled] = useSetting('midiEnabled');

  const midiHint = !midiEnabled
    ? undefined
    : midiAvailable
      ? `${midiDeviceCount} device${midiDeviceCount === 1 ? '' : 's'} connected${lastNote === null ? '' : ` · last note ${lastNote}`}.`
      : <><CircleAlert size={12} className="danger-mark" aria-hidden />MIDI is unavailable in this environment.</>;

  return <ToggleRow row={ROWS.midiEnabled} hint={midiHint} />;
}
