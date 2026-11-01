import { SETTING_RANGES } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
import { DEFAULTS } from '../../lib/settings';
import { SettingsSlider } from '../SettingsSlider';

const VOLUME = {
  min: SETTING_RANGES.micVolume[0],
  max: SETTING_RANGES.micVolume[1],
  step: 0.05,
  boostFrom: 1,
  markers: [0, 0.5, 1, 1.5, 2],
  labels: [
    { value: 0, text: '0%' },
    { value: 1, text: '100%' },
    { value: 2, text: '200%' },
  ],
};

/** The audio sliders Settings and the control-bar menus both draw: one spec each, bound to its own setting. */
export function MicVolumeSlider(): React.JSX.Element {
  const [value, set] = useSetting('micVolume');
  return <SettingsSlider {...VOLUME} snapThreshold={0.08} value={value} onChange={set} defaultValue={DEFAULTS.micVolume} />;
}

export function OutputVolumeSlider(): React.JSX.Element {
  const [value, set] = useSetting('outputVolume');
  return <SettingsSlider {...VOLUME} snapThreshold={0.04} value={value} onChange={set} defaultValue={DEFAULTS.outputVolume} />;
}

export function HoldTimeSlider(): React.JSX.Element {
  const [value, set] = useSetting('vadReleaseMs');
  return (
    <SettingsSlider
      value={value}
      onChange={set}
      snapValues={[100, 250, 500, 750, 1000, 1500, 2000, 2500, 3000]}
      labels={[
        { value: 100, text: 'Short' },
        { value: 1000, text: 'Medium' },
        { value: 3000, text: 'Long' },
      ]}
      defaultValue={DEFAULTS.vadReleaseMs}
    />
  );
}
