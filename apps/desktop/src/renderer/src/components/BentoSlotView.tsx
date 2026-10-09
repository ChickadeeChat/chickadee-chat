import { useCallback, useRef } from 'react';
import { clampSplitRatio, type BentoSlot } from '../lib/bentoLayout';
import type { PanelId } from '../lib/sidePanels';
import { SidePanel } from './SidePanel';

interface BentoSlotViewProps {
  slot: BentoSlot | null;
  side: 'left' | 'right';
  renderPanel: (panel: PanelId, embedded?: boolean) => React.ReactNode;
  onSplitRatioChange: (side: 'left' | 'right', ratio: number) => void;
  onTabChange: (side: 'left' | 'right', tab: PanelId) => void;
}

export function BentoSlotView({
  slot,
  side,
  renderPanel,
  onSplitRatioChange,
  onTabChange,
}: BentoSlotViewProps): React.JSX.Element | null {
  const splitRef = useRef<HTMLDivElement | null>(null);

  const handleSplitDividerPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!slot || slot.type !== 'split' || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const startY = e.clientY;
      const startRatio = slot.ratio;
      const height = splitRef.current?.clientHeight || 400;

      const onPointerMove = (ev: PointerEvent): void => {
        const dy = ev.clientY - startY;
        const newRatio = clampSplitRatio(startRatio + dy / height);
        onSplitRatioChange(side, newRatio);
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
    [slot, side, onSplitRatioChange],
  );

  if (!slot) return null;

  if (slot.type === 'single') {
    return <>{renderPanel(slot.panel, false)}</>;
  }

  if (slot.type === 'tabs') {
    return (
      <SidePanel panel={slot.active} className="bento-slot bento-slot--tabs">
        <div className="bento-tabs" role="tablist">
          {slot.tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={slot.active === tab}
              className={`bento-tab${slot.active === tab ? ' bento-tab--active' : ''}`}
              onClick={() => onTabChange(side, tab)}
            >
              {tab === 'chat' ? 'Chat' : 'Soundboard'}
            </button>
          ))}
        </div>
        {renderPanel(slot.active, true)}
      </SidePanel>
    );
  }

  if (slot.type === 'split') {
    return (
      <SidePanel panel={slot.top} className="bento-slot bento-slot--split">
        <div ref={splitRef} className="bento-split">
          <div className="bento-split__pane" style={{ flex: `${slot.ratio} 1 0%` }}>
            {renderPanel(slot.top, true)}
          </div>
          <div
            className="bento-split__divider resize-handle"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize vertical split"
            onPointerDown={handleSplitDividerPointerDown}
          />
          <div className="bento-split__pane" style={{ flex: `${1 - slot.ratio} 1 0%` }}>
            {renderPanel(slot.bottom, true)}
          </div>
        </div>
      </SidePanel>
    );
  }

  return null;
}
