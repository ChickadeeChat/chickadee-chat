import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useReveal } from './settingsJump';

interface SettingsDisclosureProps {
  label: string;
  /** Rows rendered inside; a jump naming one opens the disclosure, since collapsed it renders none of them. */
  rows: readonly string[];
  children: React.ReactNode;
}

/**
 * A collapsible settings subdivision, for controls most users never need to
 * touch. Styled as a settings-tab section heading rather than a boxed panel,
 * since it wraps SettingsRows that bring their own layout.
 */
export function SettingsDisclosure({
  label,
  rows,
  children,
}: SettingsDisclosureProps): React.JSX.Element {
  const [open, setOpen] = useState(false);

  useReveal({ rows }, () => setOpen(true));

  return (
    <>
      <button
        type="button"
        className={`settings-disclosure${open ? ' settings-disclosure--open' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight size={14} className="settings-disclosure__chevron" />
        <span>{label}</span>
      </button>
      {open && children}
    </>
  );
}
