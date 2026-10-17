import { Settings } from 'lucide-react';
import { openModal } from '../lib/modals';
import { ChevronMenu } from './ChevronMenu';
import { TAB_LABELS } from './settings/settingsRows';
import type { TabId } from './settings/types';

/** The frame of every control-bar chevron menu: `head` on the left, a cog that opens Settings at `settingsTab`, then the body. */
export function BarMenu({
  anchorRect,
  onClose,
  settingsTab,
  head,
  children,
}: {
  anchorRect: DOMRect;
  onClose: () => void;
  settingsTab: TabId;
  head: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  const label = `${TAB_LABELS[settingsTab]} settings`;
  return (
    <ChevronMenu anchorRect={anchorRect} onClose={onClose} width={236} className="audio-menu menu-surface" snapToControlBar>
      <div className="audio-menu__head">
        {head}
        <button
          type="button"
          className="icon-btn"
          onClick={() => {
            onClose();
            openModal({ kind: 'settings', tab: settingsTab });
          }}
          title={label}
          aria-label={label}
        >
          <Settings size={14} />
        </button>
      </div>
      {children}
    </ChevronMenu>
  );
}
