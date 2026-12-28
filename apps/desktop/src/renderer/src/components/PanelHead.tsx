import { useState } from 'react';
import { ChevronRight, Settings } from 'lucide-react';
import { PANEL_LABEL } from '@chickadee/shared';
import { openModal } from '../lib/modals';
import type { PanelId } from '../lib/sidePanels';
import { contextMenuAnchor } from './ContextMenu';
import { PanelContextMenu } from './PanelContextMenu';

interface PanelHeadProps {
  panel: PanelId;
  /** The open search, or null while folded; it takes the whole row. */
  search: React.ReactNode;
  onOpenSearch?: () => void;
  onCloseSearch: () => void;
  onStartDrag?: (e: React.PointerEvent) => void;
  className?: string;
  /** Buttons between the open search field and its ⚙. */
  actions?: React.ReactNode;
  children?: React.ReactNode;
}

/** Two stacked dot columns: ⋮ at rest, parted into a ⋮⋮ grip on hover by CSS. */
function MenuIcon(): React.JSX.Element {
  const dots = (
    <>
      <circle cx="12" cy="5" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="12" cy="19" r="1" />
    </>
  );
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <g className="panel-head__dots">{dots}</g>
      <g className="panel-head__dots panel-head__dots--b">{dots}</g>
    </svg>
  );
}

/** The header row chat and the soundboard share: tabs or chips, then one ⋮ that unfolds search and settings; the whole row drags the panel. */
export function PanelHead({
  panel,
  search,
  onOpenSearch,
  onCloseSearch,
  onStartDrag,
  className,
  actions,
  children,
}: PanelHeadProps): React.JSX.Element {
  const label = PANEL_LABEL[panel];
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <div
        className={`panel-head${className ? ` ${className}` : ''}`}
        onPointerDown={onStartDrag}
        onContextMenu={
          search
            ? undefined
            : (e) => {
                e.preventDefault();
                setMenu(contextMenuAnchor(e));
              }
        }
      >
        {search ? (
          <div className="panel-search">
            {search}
            <div className="panel-head__actions">
              {actions}
              <button
                type="button"
                className="icon-btn icon-btn--32"
                title={`${label} settings`}
                aria-label={`${label} settings`}
                onClick={() => openModal({ kind: 'settings', tab: panel })}
              >
                <Settings size={16} />
              </button>
              <button type="button" className="icon-btn icon-btn--32" title="Close search" aria-label="Close search" onClick={onCloseSearch}>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        ) : (
          <>
            {children}
            <div className="panel-head__actions">
              {onOpenSearch && (
                <button
                  type="button"
                  className="icon-btn icon-btn--32 panel-head__menu"
                  title="Search and settings, or drag to move"
                  aria-label="Search and settings"
                  onClick={onOpenSearch}
                >
                  <MenuIcon />
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {/* A sibling, not a child: React bubbles the menu's events through the row's drag and right-click handlers. */}
      {menu && <PanelContextMenu panel={panel} {...menu} onClose={() => setMenu(null)} />}
    </>
  );
}
