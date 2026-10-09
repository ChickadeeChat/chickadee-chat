import { Fragment, useCallback, useRef } from 'react';
import { Columns2 } from 'lucide-react';
import { clampSplitRatio, type BentoColumn } from '../lib/bentoLayout';
import type { PanelId } from '../lib/sidePanels';
import { SidePanel } from './SidePanel';

interface BentoSlotViewProps {
  columns: BentoColumn[];
  side: 'left' | 'right';
  renderPanel: (panel: PanelId, embedded?: boolean) => React.ReactNode;
  onSplitRatioChange: (side: 'left' | 'right', columnIndex: number, ratio: number) => void;
  onTabChange: (side: 'left' | 'right', columnIndex: number, tab: PanelId) => void;
  onUnmergeTab?: (panel: PanelId) => void;
  onStartDrag?: (panel: PanelId, e: React.PointerEvent) => void;
}

export function BentoSlotView({
  columns,
  side,
  renderPanel,
  onSplitRatioChange,
  onTabChange,
  onUnmergeTab,
  onStartDrag,
}: BentoSlotViewProps): React.JSX.Element | null {
  const splitRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const handleSplitDividerPointerDown = useCallback(
    (colIndex: number, ratio: number, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const startY = e.clientY;
      const startRatio = ratio;
      const containerEl = splitRefs.current.get(colIndex);
      const height = containerEl?.clientHeight || 400;

      const onPointerMove = (ev: PointerEvent): void => {
        const dy = ev.clientY - startY;
        const newRatio = clampSplitRatio(startRatio + dy / height);
        onSplitRatioChange(side, colIndex, newRatio);
      };

      const onPointerUp = (): void => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [side, onSplitRatioChange],
  );

  if (columns.length === 0) return null;

  return (
    <>
      {columns.map((col, index) => {
        if (col.type === 'single') {
          return <Fragment key={col.panel}>{renderPanel(col.panel, false)}</Fragment>;
        }

        if (col.type === 'tabs') {
          return (
            <SidePanel key={`tabs-${col.tabs.join('-')}`} panel={col.active} className="bento-slot bento-slot--tabs">
              <div className="bento-tabs" role="tablist">
                <div className="bento-tabs__pills">
                  {col.tabs.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={col.active === tab}
                      className={`bento-tab${col.active === tab ? ' bento-tab--active' : ''}`}
                      onClick={() => onTabChange(side, index, tab)}
                      onPointerDown={(e) => onStartDrag?.(tab, e)}
                    >
                      {tab === 'chat' ? 'Chat' : 'Soundboard'}
                    </button>
                  ))}
                </div>
                <div className="bento-tabs__actions">
                  <button
                    type="button"
                    className="bento-tab-popout"
                    title={`Pop out ${col.active} into separate column`}
                    aria-label={`Pop out ${col.active} into separate column`}
                    onClick={() => onUnmergeTab?.(col.active)}
                  >
                    <Columns2 size={13} />
                  </button>
                </div>
              </div>
              {renderPanel(col.active, true)}
            </SidePanel>
          );
        }

        if (col.type === 'split') {
          return (
            <SidePanel key={`split-${col.top}-${col.bottom}`} panel={col.top} className="bento-slot bento-slot--split">
              <div
                ref={(el) => {
                  if (el) splitRefs.current.set(index, el);
                  else splitRefs.current.delete(index);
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
                  onPointerDown={(e) => handleSplitDividerPointerDown(index, col.ratio, e)}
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
    </>
  );
}
