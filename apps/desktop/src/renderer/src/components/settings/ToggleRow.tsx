import { Toggle } from './Toggle';
import { SettingsRow } from './SettingsRow';
import type { SettingsRowDef } from './settingsRows';

export function ToggleRow({
  row,
  label,
  hint,
  value,
  onChange,
  disabled,
  nested,
}: {
  row?: SettingsRowDef;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  nested?: boolean;
}): React.JSX.Element {
  return (
    <SettingsRow row={row} label={label} hint={hint} disabled={disabled} nested={nested}>
      <Toggle on={value} onClick={() => onChange(!value)} />
    </SettingsRow>
  );
}
