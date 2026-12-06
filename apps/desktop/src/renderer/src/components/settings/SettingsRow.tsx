import { createContext, useId } from 'react';
import type { SettingsRowDef } from './settingsRows';

/** The id of the row's label, which names a `Toggle` inside the row. */
export const RowLabelId = createContext<string | undefined>(undefined);

/**
 * Layout shell for a settings row: a label + optional hint on the left, a control
 * (passed as children) on the right. Replaces the `settings-row` / `settings-row__label`
 * markup repeated across every tab. `disabled` dims the row via `.is-disabled` and makes it `inert`, so its controls take neither clicks nor focus.
 * A declared `row` supplies the label and hint; `label` and `hint` replace them.
 */
export function SettingsRow({
  row,
  label,
  hint,
  disabled = false,
  nested = false,
  children,
}: {
  row?: SettingsRowDef;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
  nested?: boolean;
  children?: React.ReactNode;
}): React.JSX.Element {
  const shownHint = hint ?? row?.hint;
  const labelId = useId();
  return (
    <div
      data-row={row?.id}
      className={`settings-row${nested ? ' settings-row--nested' : ''}${disabled ? ' is-disabled' : ''}`}
      inert={disabled}
    >
      <div className="settings-row__label">
        <span id={labelId}>{label ?? row?.label}</span>
        {shownHint && <span className="hint">{shownHint}</span>}
      </div>
      <RowLabelId.Provider value={labelId}>{children}</RowLabelId.Provider>
    </div>
  );
}
