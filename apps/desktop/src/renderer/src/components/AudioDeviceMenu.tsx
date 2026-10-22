import { deviceOptions, useMediaDevices } from '../hooks/useMediaDevices';
import { CustomSelect } from './CustomSelect';
import { KeybindControl } from './KeybindControl';
import { useKeybindConflicts } from '../hooks/useKeybindConflicts';
import { useSetting } from '../hooks/useSetting';
import { KEYBIND_LABELS } from '../lib/keybindConflicts';
import { MicVolumeSlider, OutputVolumeSlider } from './settings/audioSliders';
import { BarMenu } from './BarMenu';

interface AudioDeviceMenuProps {
  mode: 'input' | 'output';
  onClose: () => void;
  anchorRect: DOMRect;
}

/** The settings each side of the menu shows: its device, its volume, and the key that silences it. */
const SIDES = {
  input: { device: 'inputDeviceId', volume: 'micVolume', key: 'muteKey', keyMode: 'muteMode' },
  output: { device: 'outputDeviceId', volume: 'outputVolume', key: 'deafenKey', keyMode: 'deafenMode' },
} as const;

export function AudioDeviceMenu({
  mode,
  onClose,
  anchorRect,
}: AudioDeviceMenuProps): React.JSX.Element {
  const side = SIDES[mode];
  const scan = useMediaDevices();
  const [selectedDeviceId, onSelectDevice] = useSetting(side.device);
  const [volume] = useSetting(side.volume);
  const [keybindValue, onChangeKeybind] = useSetting(side.key);
  const [keybindMode, onChangeKeybindMode] = useSetting(side.keyMode);
  const conflictFor = useKeybindConflicts();
  const isInput = mode === 'input';
  const options = deviceOptions(isInput ? scan.inputs : scan.outputs, isInput ? scan.defaultInput : scan.defaultOutput);
  const volumePct = Math.round(volume * 100);


  return (
    <BarMenu
      anchorRect={anchorRect}
      onClose={onClose}
      settingsTab="audio"
      head={<div className="label">{isInput ? 'Input device' : 'Output device'}</div>}
    >
        <CustomSelect
          value={selectedDeviceId}
          onChange={onSelectDevice}
          options={options}
        />

        <div className="label audio-menu__value-label" style={{ marginTop: 'var(--s-2)' }}>
          <span>{isInput ? 'Mic volume' : 'Output volume'}</span>
          <span>{volumePct}%</span>
        </div>
        {isInput ? <MicVolumeSlider /> : <OutputVolumeSlider />}

        <KeybindControl
          mode={keybindMode}
          onChangeMode={onChangeKeybindMode}
          value={keybindValue}
          onChange={onChangeKeybind}
          clearLabel={`${KEYBIND_LABELS[side.key]} keybind`}
          modeLabel={isInput ? 'Mute mode' : 'Deafen mode'}
          conflict={conflictFor(side.key)}
        />
    </BarMenu>
  );
}
