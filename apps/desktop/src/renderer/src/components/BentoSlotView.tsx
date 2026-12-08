import { Fragment, useRef, useState } from 'react';
import { Columns2 } from 'lucide-react';
import { PANEL_LABEL } from '@chickadee/shared';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { useLiveChat } from '../lib/liveChat';
import type { VisibleColumn } from '../lib/bentoLayout';
import { frontPanel, hidePanel, popOutPanel, selectTab, startSplitDrag } from '../lib/panelLayout';
import type { PanelId } from '../lib/sidePanels';
import { contextMenuAnchor } from './ContextMenu';
import { PanelContextMenu } from './PanelContextMenu';
import { SidePanel } from './SidePanel';
import { UnreadBadge } from './UnreadBadge';

interface BentoSlotViewProps {
  columns: VisibleColumn[];
  renderPanel: (panel: PanelId, embedded?: boolean) => React.ReactNode;
  onStartDrag?: (panel: PanelId, e: React.PointerEvent) => void;
}

export function BentoSlotView({
  columns,
  renderPanel,
  onStartDrag,
}: BentoSlotViewProps): React.JSX.Element | null {
  const splitRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const twoColumnsFit = usePanelLayout((layout) => layout.twoColumnsFit);
  const [menu, setMenu] = useState<{ panel: PanelId; x: number; y: number } | null>(null);
  const chatUnread = useLiveChat((c) => c?.unread ?? 0);

  if (columns.length === 0) return null;

  return (
    <>
      {columns.map((col) => {
        if (col.type === 'single') {
          return <Fragment key={col.panel}>{renderPanel(col.panel, false)}</Fragment>;
        }

        if (col.type === 'tabs') {
          return (
            <SidePanel key={col.auto ? 'auto-tabs' : `tabs-${col.tabs.join('-')}`} panel={col.owner} column className="bento-slot bento-slot--tabs">
              <div className="bento-tabs" role="tablist">
                <div className="bento-tabs__pills">
                  {col.tabs.map((tab) => (
                    <button
                      key={tab}
                      data-bento-tab={col.auto ? undefined : tab}
                      type="button"
                      role="tab"
                      aria-selected={col.active === tab}
                      className={`bento-tab${col.active === tab ? ' bento-tab--active' : ''}`}
                      onClick={() => (col.auto ? frontPanel(tab) : selectTab(col.index, tab))}
                      onPointerDown={(e) => onStartDrag?.(tab, e)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setMenu({ panel: tab, ...contextMenuAnchor(e) });
                      }}
                      onAuxClick={(e) => {
                        if (e.button === 1) hidePanel(tab);
                      }}
                    >
                      {PANEL_LABEL[tab]}
                      <UnreadBadge count={tab === 'chat' ? chatUnread : 0} />
                    </button>
                  ))}
                </div>
                {!col.auto && (
                  <div className="bento-tabs__actions">
                    <button
                      type="button"
                      className="bento-tab-popout"
                      disabled={!twoColumnsFit}
                      title={twoColumnsFit ? `Pop out ${col.active} into separate column` : `Widen the window to pop out ${col.active}`}
                      aria-label={`Pop out ${col.active} into separate column`}
                      onClick={() => popOutPanel(col.active)}
                    >
                      <Columns2 size={16} />
                    </button>
                  </div>
                )}
              </div>
              {renderPanel(col.active, true)}
            </SidePanel>
          );
        }

        if (col.type === 'split') {
          return (
            <SidePanel key={`split-${col.top}-${col.bottom}`} panel={col.owner} column className="bento-slot bento-slot--split">
              <div
                ref={(el) => {
                  if (el) splitRefs.current.set(col.index, el);
                  else splitRefs.current.delete(col.index);
                }}
                className="bento-split"
              >
                <div className="bento-split__pane" style={{ flex: `${col.ratio} 1 0%` }}>
                  {renderPanel(col.top, true)}
                </div>
                <div
                  className="bento-split__divider resize-handle"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize vertical split"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    startSplitDrag(e, col.index, col.ratio, splitRefs.current.get(col.index)?.clientHeight || 400);
                  }}
                />
                <div className="bento-split__pane" style={{ flex: `${1 - col.ratio} 1 0%` }}>
                  {renderPanel(col.bottom, true)}
                </div>
              </div>
            </SidePanel>
          );
        }

        return null;
      })}
      {menu && <PanelContextMenu {...menu} onClose={() => setMenu(null)} />}
    </>
  );
}
