import { SegmentedGroup } from '../SegmentedGroup';
import { SettingsRow } from './SettingsRow';
import type { SettingsRowDef } from './settingsRows';

export function SegmentedRow<T extends string>({
  row,
  label,
  hint,
  value,
  onChange,
  options,
  disabled,
}: {
  row?: SettingsRowDef;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: React.ReactNode }[];
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <SettingsRow row={row} label={label} hint={hint} disabled={disabled}>
      <SegmentedGroup value={value} onChange={onChange} options={options} />
    </SettingsRow>
  );
}
