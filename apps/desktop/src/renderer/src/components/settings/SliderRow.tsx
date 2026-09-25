import { SettingsSlider } from '../SettingsSlider';
import { MicLevelMeter } from './MicMeter';
import { SettingsRow } from './SettingsRow';
import type { SettingsRowDef } from './settingsRows';

/**
 * A settings row whose control is a `SettingsSlider`. Three layouts:
 *  - with `meter`: slider + live mic meter stacked in a `.mic-control-wrap`,
 *  - `constrained` (no meter): slider in a width-capped `.slider-wrap`,
 *  - default: a bare full-width slider.
 */
export function SliderRow({
  row,
  label,
  hint,
  slider,
  meter,
  constrained = true,
  disabled,
}: {
  row?: SettingsRowDef;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  slider: React.ComponentProps<typeof SettingsSlider>;
  meter?: React.ComponentProps<typeof MicLevelMeter>;
  constrained?: boolean;
  disabled?: boolean;
}): React.JSX.Element {
  let control: React.ReactNode;
  if (meter) {
    control = (
      <div className="mic-control-wrap">
        <SettingsSlider {...slider} />
        <MicLevelMeter {...meter} />
      </div>
    );
  } else if (constrained) {
    control = (
      <div className="slider-wrap">
        <SettingsSlider {...slider} />
      </div>
    );
  } else {
    control = <SettingsSlider {...slider} />;
  }

  return (
    <SettingsRow row={row} label={label} hint={hint} disabled={disabled}>
      {control}
    </SettingsRow>
  );
}
