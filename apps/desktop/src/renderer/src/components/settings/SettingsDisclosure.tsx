import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';

interface SettingsDisclosureProps {
  label: string;
  /**
   * Section ids rendered inside this disclosure. Settings search jumps by id,
   * and a collapsed disclosure doesn't render its children — so without this
   * the jump would silently land on nothing. Matching ids force it open.
   */
  sectionIds?: readonly string[];
  /** The section settings search is currently jumping to, if any. */
  openSectionId?: string | null;
  children: React.ReactNode;
}

/**
 * A collapsible settings subdivision, for controls most users never need to
 * touch. Mirrors the Advanced Connection Settings disclosure in Space Settings,
 * but styled as a settings-tab section heading rather than a boxed panel, since
 * it wraps SettingsRows that bring their own layout.
 */
export function SettingsDisclosure({
  label,
  sectionIds,
  openSectionId,
  children,
}: SettingsDisclosureProps): React.JSX.Element {
  const [open, setOpen] = useState(false);

  // Opening on a search jump is an effect rather than derived state, because
  // the user must still be able to collapse it again afterwards.
  useEffect(() => {
    if (openSectionId && sectionIds?.includes(openSectionId)) setOpen(true);
    // sectionIds is a literal array at the call site; keying on the joined
    // string keeps a new identity each render from re-firing this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSectionId, sectionIds?.join('|')]);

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
