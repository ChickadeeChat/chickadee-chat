import type { SettingsRowDef } from './settingsRows';

/**
 * Layout shell for a settings row: a label + optional hint on the left, a control
 * (passed as children) on the right. Replaces the `settings-row` / `settings-row__label`
 * markup repeated across every tab. `disabled` dims the row via `.is-disabled` and makes it `inert`, so its controls take neither clicks nor focus.
 * A declared `row` supplies the label and hint; `label` and `hint` replace them.
 */
export function SettingsRow({
  id,
  row,
  label,
  hint,
  disabled = false,
  nested = false,
  children,
}: {
  id?: string;
  row?: SettingsRowDef;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
  nested?: boolean;
  children?: React.ReactNode;
}): React.JSX.Element {
  const shownHint = hint ?? row?.hint;
  return (
    <div
      id={id}
      className={`settings-row${nested ? ' settings-row--nested' : ''}${disabled ? ' is-disabled' : ''}`}
      inert={disabled}
    >
      <div className="settings-row__label">
        <span>{label ?? row?.label}</span>
        {shownHint && <span className="hint">{shownHint}</span>}
      </div>
      {children}
    </div>
  );
}
