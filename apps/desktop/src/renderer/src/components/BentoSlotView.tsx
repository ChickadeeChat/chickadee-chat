import { Fragment, useCallback, useRef, useState } from 'react';
import { Columns2 } from 'lucide-react';
import { PANEL_LABEL, clampSplitRatio } from '@chickadee/shared';
import { usePanelLayout } from '../hooks/usePanelLayout';
import type { VisibleColumn } from '../lib/bentoLayout';
import { dragSplit, frontPanel, hidePanel, popOutPanel, selectTab } from '../lib/panelLayout';
import type { PanelId } from '../lib/sidePanels';
import { contextMenuAnchor } from './ContextMenu';
import { PanelContextMenu } from './PanelContextMenu';
import { SidePanel } from './SidePanel';
import { UnreadBadge } from './UnreadBadge';

interface BentoSlotViewProps {
  columns: VisibleColumn[];
  renderPanel: (panel: PanelId, embedded?: boolean) => React.ReactNode;
  onStartDrag?: (panel: PanelId, e: React.PointerEvent) => void;
  unread?: Partial<Record<PanelId, number>>;
}

export function BentoSlotView({
  columns,
  renderPanel,
  onStartDrag,
  unread,
}: BentoSlotViewProps): React.JSX.Element | null {
  const splitRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const twoColumnsFit = usePanelLayout((layout) => layout.twoColumnsFit);
  const [menu, setMenu] = useState<{ panel: PanelId; x: number; y: number } | null>(null);

  const handleSplitDividerPointerDown = useCallback(
    (colIndex: number, ratio: number, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const startY = e.clientY;
      const startRatio = ratio;
      const containerEl = splitRefs.current.get(colIndex);
      const height = containerEl?.clientHeight || 400;
      let last: number | null = null;

      const onPointerMove = (ev: PointerEvent): void => {
        last = clampSplitRatio(startRatio + (ev.clientY - startY) / height);
        dragSplit(colIndex, last, false);
      };

      const onPointerUp = (): void => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        if (last !== null) dragSplit(colIndex, last, true);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [],
  );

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
                      <UnreadBadge count={unread?.[tab] ?? 0} />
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
                      <Columns2 size={13} />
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
                  onPointerDown={(e) => handleSplitDividerPointerDown(col.index, col.ratio, e)}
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
