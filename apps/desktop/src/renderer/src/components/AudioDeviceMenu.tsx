import { Settings } from 'lucide-react';
import { deviceOptions, useMediaDevices } from '../hooks/useMediaDevices';
import { CustomSelect } from './CustomSelect';
import { KeybindControl } from './KeybindControl';
import { useKeybindConflicts } from '../hooks/useKeybindConflicts';
import { useSetting } from '../hooks/useSetting';
import { KEYBIND_LABELS } from '../lib/keybindConflicts';
import { DEFAULTS } from '../lib/settings';
import { SettingsSlider } from './SettingsSlider';
import { ChevronMenu } from './ChevronMenu';

interface AudioDeviceMenuProps {
  mode: 'input' | 'output';
  onOpenVoiceSettings: () => void;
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
  onOpenVoiceSettings,
  onClose,
  anchorRect,
}: AudioDeviceMenuProps): React.JSX.Element {
  const side = SIDES[mode];
  const devices = useMediaDevices()[mode === 'input' ? 'inputs' : 'outputs'];
  const [selectedDeviceId, onSelectDevice] = useSetting(side.device);
  const [volume, onChangeVolume] = useSetting(side.volume);
  const [keybindValue, onChangeKeybind] = useSetting(side.key);
  const [keybindMode, onChangeKeybindMode] = useSetting(side.keyMode);
  const conflictFor = useKeybindConflicts();
  const isInput = mode === 'input';
  const volumeMax = 2;
  const volumePct = Math.round(volume * 100);


  return (
    <ChevronMenu anchorRect={anchorRect} onClose={onClose} width={236} className="audio-menu menu-surface" snapToControlBar={true}>
        <div className="audio-menu__head">
          <div className="label">
            {isInput ? 'Input device' : 'Output device'}
          </div>
          <button type="button" className="icon-btn" onClick={onOpenVoiceSettings} title="Voice settings" aria-label="Voice settings">
            <Settings size={14} />
          </button>
        </div>
        <CustomSelect
          value={selectedDeviceId}
          onChange={onSelectDevice}
          options={deviceOptions(devices)}
        />

        <div className="label audio-menu__value-label" style={{ marginTop: 'var(--s-2)' }}>
          <span>{isInput ? 'Mic volume' : 'Output volume'}</span>
          <span>{volumePct}%</span>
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
          clearLabel={`${KEYBIND_LABELS[side.key]} keybind`}
          modeLabel={isInput ? 'Mute mode' : 'Deafen mode'}
          conflict={conflictFor(side.key)}
        />
    </ChevronMenu>
  );
}
