import type { PersistedSettings } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
import { SegmentedGroup } from '../SegmentedGroup';
import { SettingsRow } from './SettingsRow';
import type { OptionsRowKey, ROWS, RowKeyOf, SettingsRowDef } from './settingsRows';

export function SegmentedRow<K extends RowKeyOf<string> & OptionsRowKey>({
  row,
  hint,
  disabled,
}: {
  row: (typeof ROWS)[K];
  hint?: React.ReactNode;
  disabled?: boolean;
}): React.JSX.Element {
  const [value, set] = useSetting(row.id as K);
  const options = Object.entries((row as SettingsRowDef).options!).map(([v, label]) => ({ value: v as PersistedSettings[K], label }));
  return (
    <SettingsRow row={row} hint={hint} disabled={disabled}>
      <SegmentedGroup value={value} onChange={set} options={options} />
    </SettingsRow>
  );
}
