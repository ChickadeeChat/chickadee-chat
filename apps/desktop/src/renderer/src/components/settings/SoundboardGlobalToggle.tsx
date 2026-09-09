import { useSetting } from '../../hooks/useSetting';
import { ToggleRow } from './ToggleRow';

interface SoundboardGlobalToggleProps {
  disabled: boolean;
}

/**
 * Whether a trigger position's KEY fires while another app is focused — hosted
 * by BOTH Settings → Keybindings (beside the positions it governs) and Settings
 * → Soundboard (where someone setting the feature up looks first). One value,
 * two entry points, like `customSignalingUrl`; shared as a component so the hint
 * can't drift.
 *
 * MIDI needs nothing here: it is not keyboard input, so it has no focus rule to
 * configure, and its one switch is app-wide under Keybindings.
 */
export function SoundboardGlobalToggle({ disabled }: SoundboardGlobalToggleProps): React.JSX.Element {
  const [global, onChangeGlobal] = useSetting('soundboardHotkeysGlobal');

  return (
    <ToggleRow
      label="Trigger while other apps are focused"
      hint="Allow soundboard hotkeys to trigger while other apps are focused."
      value={global}
      onChange={onChangeGlobal}
      disabled={disabled}
    />
  );
}
