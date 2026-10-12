import type { PersistedSettings } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
import { SettingsRow } from './SettingsRow';
import { CustomSelect } from '../CustomSelect';
import type { ROWS, RowKeyOf } from './settingsRows';

export function SelectRow<K extends RowKeyOf<string | number>>({
  row,
  hint,
  options,
  disabled,
}: {
  row: (typeof ROWS)[K];
  hint?: React.ReactNode;
  options: { value: PersistedSettings[K]; label: string }[];
  disabled?: boolean;
}): React.JSX.Element {
  const [value, set] = useSetting(row.id as K);
  return (
    <SettingsRow row={row} hint={hint} disabled={disabled}>
      <CustomSelect
        value={String(value)}
        onChange={(v) => set(options.find((o) => String(o.value) === v)!.value)}
        options={options.map((o) => ({ value: String(o.value), label: o.label }))}
        className="settings-select"
      />
    </SettingsRow>
  );
}
