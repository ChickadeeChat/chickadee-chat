import { SettingsSlider } from '../SettingsSlider';
import { SettingsRow } from './SettingsRow';
import type { SettingsRowDef } from './settingsRows';

/**
 * A settings row whose control is a `SettingsSlider`. Two layouts:
 *  - `constrained`: slider in a width-capped `.slider-wrap`,
 *  - default: a bare full-width slider.
 */
export function SliderRow({
  row,
  label,
  hint,
  slider,
  constrained = true,
  disabled,
}: {
  row?: SettingsRowDef;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  slider: React.ComponentProps<typeof SettingsSlider>;
  constrained?: boolean;
  disabled?: boolean;
}): React.JSX.Element {
  let control: React.ReactNode;
  if (constrained) {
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
