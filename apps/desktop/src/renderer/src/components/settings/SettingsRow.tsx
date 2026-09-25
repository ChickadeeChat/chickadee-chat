import type { SettingsRowDef } from './settingsRows';

/**
 * Layout shell for a settings row: a label + optional hint on the left, a control
 * (passed as children) on the right. Replaces the `settings-row` / `settings-row__label`
 * markup repeated across every tab. `disabled` dims + disables the row via `.is-disabled`.
 * A declared `row` supplies the label and hint; `label` and `hint` replace them.
 */
export function SettingsRow({
  id,
  row,
  label,
  hint,
  disabled = false,
  nested = false,
  leading,
  children,
}: {
  id?: string;
  row?: SettingsRowDef;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
  nested?: boolean;
  /** Optional controls rendered in the row's left gutter, before the label (e.g. per-cue "choose file" buttons). Widen the row's inset via `settings-row--wide` when used. */
  leading?: React.ReactNode;
  children?: React.ReactNode;
}): React.JSX.Element {
  const shownHint = hint ?? row?.hint;
  return (
    <div
      id={id}
      className={`settings-row${nested ? ' settings-row--nested' : ''}${leading ? ' settings-row--wide' : ''}${disabled ? ' is-disabled' : ''}`}
    >
      {leading && <div className="settings-row__leading">{leading}</div>}
      <div className="settings-row__label">
        <span>{label ?? row?.label}</span>
        {shownHint && <span className="hint">{shownHint}</span>}
      </div>
      {children}
    </div>
  );
}
