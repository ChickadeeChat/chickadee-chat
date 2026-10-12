import type { PersistedSettings } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
import { SegmentedGroup } from '../SegmentedGroup';
import { SettingsRow } from './SettingsRow';
import type { ROWS, RowKeyOf } from './settingsRows';

export function SegmentedRow<K extends RowKeyOf<string>>({
  row,
  hint,
  options,
  disabled,
}: {
  row: (typeof ROWS)[K];
  hint?: React.ReactNode;
  options: { value: PersistedSettings[K]; label: React.ReactNode }[];
  disabled?: boolean;
}): React.JSX.Element {
  const [value, set] = useSetting(row.id as K);
  return (
    <SettingsRow row={row} hint={hint} disabled={disabled}>
      <SegmentedGroup value={value} onChange={set} options={options} />
    </SettingsRow>
  );
}
