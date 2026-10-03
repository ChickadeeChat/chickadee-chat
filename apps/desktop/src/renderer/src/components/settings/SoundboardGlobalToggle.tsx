import { useSetting } from '../../hooks/useSetting';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

interface SoundboardGlobalToggleProps {
  disabled: boolean;
}

/**
 * Whether a trigger position's KEY fires while another app is focused — hosted
 * by BOTH Settings → Keybindings (beside the soundboard panel key) and Settings
 * → Soundboard (where someone setting the feature up looks first). One value,
 * two entry points, one row declaration.
 *
 * MIDI needs nothing here: it is not keyboard input, so it has no focus rule to
 * configure, and its one switch is app-wide under Keybindings.
 */
export function SoundboardGlobalToggle({ disabled }: SoundboardGlobalToggleProps): React.JSX.Element {
  const [global, onChangeGlobal] = useSetting('soundboardHotkeysGlobal');

  return (
    <ToggleRow
      row={ROWS.soundboardHotkeysGlobal}
      value={global}
      onChange={onChangeGlobal}
      disabled={disabled}
    />
  );
}
