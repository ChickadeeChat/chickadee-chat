import { useSetting } from '../../hooks/useSetting';
import { DEFAULTS } from '../../lib/settings';
import { SettingsSlider } from '../SettingsSlider';
import { SettingsRow } from './SettingsRow';
import type { ROWS, RowKeyOf } from './settingsRows';

export function SliderRow({
  row,
  hint,
  slider,
  disabled,
}: {
  row: (typeof ROWS)[RowKeyOf<number>];
  hint?: React.ReactNode;
  slider: Omit<React.ComponentProps<typeof SettingsSlider>, 'value' | 'onChange' | 'defaultValue'>;
  disabled?: boolean;
}): React.JSX.Element {
  const [value, set] = useSetting(row.id);
  return (
    <SettingsRow row={row} hint={hint} disabled={disabled}>
      <div className="slider-wrap">
        <SettingsSlider {...slider} value={value} onChange={set} defaultValue={DEFAULTS[row.id]} />
      </div>
    </SettingsRow>
  );
}
