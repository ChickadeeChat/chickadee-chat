import { useSetting } from '../../hooks/useSetting';
import { Toggle } from './Toggle';
import { SettingsRow } from './SettingsRow';
import type { ROWS, RowKeyOf } from './settingsRows';

export function ToggleRow({
  row,
  hint,
  disabled,
  nested,
}: {
  row: (typeof ROWS)[RowKeyOf<boolean>];
  hint?: React.ReactNode;
  disabled?: boolean;
  nested?: boolean;
}): React.JSX.Element {
  const [value, set] = useSetting(row.id);
  return (
    <SettingsRow row={row} hint={hint} disabled={disabled} nested={nested}>
      <Toggle on={value} onClick={() => set(!value)} />
    </SettingsRow>
  );
}
