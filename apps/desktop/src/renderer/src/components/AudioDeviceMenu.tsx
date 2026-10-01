import { Settings } from 'lucide-react';
import type { MediaDeviceOption } from '../hooks/useMediaDevices';
import { CustomSelect } from './CustomSelect';
import { KeybindControl } from './KeybindControl';
import { useKeybindConflicts } from '../hooks/useKeybindConflicts';
import { useSetting } from '../hooks/useSetting';
import { DEFAULTS } from '../lib/settings';
import { SettingsSlider } from './SettingsSlider';
import { ChevronMenu } from './ChevronMenu';

interface AudioDeviceMenuProps {
  mode: 'input' | 'output';
  devices: MediaDeviceOption[];
  onOpenVoiceSettings: () => void;
  onClose: () => void;
  anchorRect: DOMRect;
}

/** The settings each side of the menu shows: its device, its volume, and the key that silences it. */
const SIDES = {
  input: { device: 'inputDeviceId', volume: 'micVolume', key: 'muteKey', keyMode: 'muteMode', keybindLabel: 'Mute/Unmute key' },
  output: { device: 'outputDeviceId', volume: 'outputVolume', key: 'deafenKey', keyMode: 'deafenMode', keybindLabel: 'Deafen/Undeafen key' },
} as const;

export function AudioDeviceMenu({
  mode,
  devices,
  onOpenVoiceSettings,
  onClose,
  anchorRect,
}: AudioDeviceMenuProps): React.JSX.Element {
  const side = SIDES[mode];
  const [selectedDeviceId, onSelectDevice] = useSetting(side.device);
  const [volume, onChangeVolume] = useSetting(side.volume);
  const [keybindValue, onChangeKeybind] = useSetting(side.key);
  const [keybindMode, onChangeKeybindMode] = useSetting(side.keyMode);
  const conflictFor = useKeybindConflicts();
  const isInput = mode === 'input';
  const volumeMax = 2;
  const volumePct = Math.round(volume * 100);

  const deviceOptions = [
    { value: '', label: 'System Default' },
    ...devices.map((d) => ({ value: d.deviceId, label: d.label })),
  ];

  return (
    <ChevronMenu anchorRect={anchorRect} onClose={onClose} width={280} className="audio-menu menu-surface" snapToControlBar={true}>
        <div className="label">
          {isInput ? 'Input Device' : 'Output Device'}
        </div>
        <CustomSelect
          value={selectedDeviceId}
          onChange={onSelectDevice}
          options={deviceOptions}
        />

        <div className="label" style={{ marginTop: 'var(--s-2)' }}>
          {isInput ? `Mic Volume — ${volumePct}%` : `Output Volume — ${volumePct}%`}
        </div>
        <SettingsSlider
          min={0}
          max={volumeMax}
          step={0.05}
          value={volume}
          onChange={onChangeVolume}
          boostFrom={1}
          markers={[0, 0.5, 1, 1.5, 2]}
          labels={[
            { value: 0, text: '0%' },
            { value: 1, text: '100%' },
            { value: 2, text: '200%' },
          ]}
          defaultValue={isInput ? DEFAULTS.micVolume : DEFAULTS.outputVolume}
        />

        <KeybindControl
          mode={keybindMode}
          onChangeMode={onChangeKeybindMode}
          value={keybindValue}
          onChange={onChangeKeybind}
          clearLabel={`${side.keybindLabel} keybind`}
          modeLabel={isInput ? 'Mute Mode' : 'Deafen Mode'}
          conflict={conflictFor(side.key)}
        />

        <hr className="audio-menu__divider" />

        <button className="audio-menu__settings-link" onClick={onOpenVoiceSettings}>
          <Settings size={11} />
          Voice Settings
        </button>
    </ChevronMenu>
  );
}
