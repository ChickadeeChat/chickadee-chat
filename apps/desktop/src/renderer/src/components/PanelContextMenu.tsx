import { Columns2, Settings, SquaresUnite, X } from 'lucide-react';
import { PANEL_LABEL } from '@chickadee/shared';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { mergeTarget } from '../lib/bentoLayout';
import { openModal } from '../lib/modals';
import { hidePanel, mergePanel, popOutPanel } from '../lib/panelLayout';
import type { PanelId } from '../lib/sidePanels';
import { ContextMenu } from './ContextMenu';

interface PanelContextMenuProps {
  panel: PanelId;
  x: number;
  y: number;
  onClose: () => void;
}

/** Right-click menu for a bento tab or a panel's header row: its settings, Pop out when it sits in a stored tab group, Merge panels when another open panel shows outside its group, Close. */
export function PanelContextMenu({ panel, x, y, onClose }: PanelContextMenuProps): React.JSX.Element {
  const label = PANEL_LABEL[panel];
  const inStoredTabs = usePanelLayout((l) => l.columns.some((c) => c.type === 'tabs' && !c.auto && c.tabs.includes(panel)));
  const twoColumnsFit = usePanelLayout((l) => l.twoColumnsFit);
  const mergeWith = usePanelLayout((l) => mergeTarget(l.columns, panel));

  return (
    <ContextMenu x={x} y={y} onClose={onClose}>
      <>
        <button
          className="menu-item"
          onClick={() => {
            openModal({ kind: 'settings', tab: panel });
            onClose();
          }}
        >
          <Settings size={14} />
          {`${label} settings`}
        </button>
        {inStoredTabs && (
          <button
            className="menu-item"
            disabled={!twoColumnsFit}
            title={twoColumnsFit ? undefined : `Widen the window to pop out ${panel}`}
            onClick={() => {
              popOutPanel(panel);
              onClose();
            }}
          >
            <Columns2 size={14} />
            Pop out
          </button>
        )}
        {mergeWith && (
          <button
            className="menu-item"
            onClick={() => {
              mergePanel(panel, mergeWith);
              onClose();
            }}
          >
            <SquaresUnite size={14} />
            Merge panels
          </button>
        )}
        <button
          className="menu-item"
          onClick={() => {
            hidePanel(panel);
            onClose();
          }}
        >
          <X size={14} />
          {`Close ${label}`}
        </button>
      </>
    </ContextMenu>
  );
}
