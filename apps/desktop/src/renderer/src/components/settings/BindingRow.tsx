import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSetting } from '../../hooks/useSetting';
import { KEYBIND_LABELS, type KeybindSettingKey } from '../../lib/keybindConflicts';
import { isBindingLive } from '../../lib/keyBindings';
import { KeybindRow } from '../KeybindRow';
import { MidiLearnControl } from './MidiLearnControl';
import { SettingsRow } from './SettingsRow';
import type { ROWS } from './settingsRows';

/**
 * One action's key and MIDI note, each with its conflict warning, all read from
 * the row's declaration: the row's id IS the setting, so nothing a tab passes
 * can pair a row with another action's key.
 */
export function BindingRow({
  row,
  disabled: disabledByCaller = false,
}: {
  row: (typeof ROWS)[KeybindSettingKey];
  /** A reason beyond the feature gate, which the row reads itself. */
  disabled?: boolean;
}): React.JSX.Element {
  const [key, setKey] = useSetting(row.id);
  const [chatEnabled] = useSetting('chatEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const disabled = disabledByCaller || !isBindingLive(row.id, { chatEnabled, soundboardEnabled, soundboardCustomEnabled });
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();
  const name = KEYBIND_LABELS[row.id];
  return (
    <SettingsRow row={row} disabled={disabled}>
      <div className="kb-position-row">
        <KeybindRow value={key} onChange={setKey} clearLabel={`${name} keybind`} disabled={disabled} conflict={conflictFor(row.id)} />
        <MidiLearnControl bindingId={row.id} label={name} disabled={disabled} conflict={midiConflictFor(row.id)} />
      </div>
    </SettingsRow>
  );
}
