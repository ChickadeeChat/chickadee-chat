import { useSetting } from '../../hooks/useSetting';
import { ToggleRow } from './ToggleRow';

interface SoundboardTriggerTogglesProps {
  midiAvailable: boolean;
  midiDeviceCount: number;
  disabled: boolean;
}

/**
 * How a trigger position can be fired — hosted by BOTH Settings → Keybindings
 * (beside the positions they govern) and Settings → Soundboard (where someone
 * setting the feature up looks first). One value, two entry points, like
 * `customSignalingUrl`; shared as a component so the hints can't drift.
 */
export function SoundboardTriggerToggles({
  midiAvailable,
  midiDeviceCount,
  disabled,
}: SoundboardTriggerTogglesProps): React.JSX.Element {
  const [global, onChangeGlobal] = useSetting('soundboardHotkeysGlobal');
  const [midiEnabled, onChangeMidiEnabled] = useSetting('soundboardMidiEnabled');

  const midiHint = !midiEnabled
    ? 'Trigger sounds from a connected MIDI controller or launchpad.'
    : midiAvailable
      ? `${midiDeviceCount} device${midiDeviceCount === 1 ? '' : 's'} connected.`
      : 'MIDI is unavailable in this environment.';

  return (
    <>
      <ToggleRow
        label="Trigger while other apps are focused"
        hint="Allow soundboard hotkeys to trigger while other apps are focused."
        value={global}
        onChange={onChangeGlobal}
        disabled={disabled}
      />

      <ToggleRow label="MIDI input" hint={midiHint} value={midiEnabled} onChange={onChangeMidiEnabled} disabled={disabled} />
    </>
  );
}
