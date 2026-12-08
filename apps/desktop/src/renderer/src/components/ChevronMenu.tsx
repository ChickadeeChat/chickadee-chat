import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useOverlay } from '../lib/overlays';

/**
 * Centers a popover over its anchor button (above by default, below when
 * `placement: 'below'`, or to the left when `placement: 'left'`), clamped to
 * stay 8px inside the viewport; above/below flips when only the other side fits. Pure (viewport dims passed in) so it's
 * unit-testable in node.
 */
export function computeChevronPosition(
  anchorRect: DOMRect,
  width: number,
  viewportWidth: number,
  viewportHeight: number,
  placement: 'above' | 'below' | 'left' = 'above',
  height = 320,
): { left: number; top?: number; bottom?: number } {
  const gap = 8;
  if (placement === 'left') {
    const rawLeft = anchorRect.left - width - gap;
    const left = Math.max(8, Math.min(rawLeft, viewportWidth - width - 8));
    const anchorCenterY = anchorRect.top + ((anchorRect as { height?: number }).height ?? 0) / 2;
    const rawTop = anchorCenterY - height / 2;
    const top = Math.max(8, Math.min(rawTop, viewportHeight - height - 8));
    return { left, top };
  }
  const rawLeft = anchorRect.left + anchorRect.width / 2 - width / 2;
  const left = Math.max(8, Math.min(rawLeft, viewportWidth - width - 8));
  const fitsAbove = anchorRect.top - gap - height >= 8;
  const fitsBelow = anchorRect.bottom + gap + height <= viewportHeight - 8;
  const below = placement === 'below' ? fitsBelow || !fitsAbove : !fitsAbove && fitsBelow;
  if (below) return { left, top: anchorRect.bottom + gap };
  return { left, bottom: viewportHeight - anchorRect.top + gap };
}

/** The control bar sits on top iff more of the window is below it than above. */
export function barOnTop(barRect: DOMRect, viewportHeight: number): boolean {
  return barRect.top < viewportHeight - barRect.bottom;
}

/** Opens a popover 8px off the bar's near edge, whichever side the bar is on. */
export function snapToBar(barRect: DOMRect, viewportHeight: number): { top: number } | { bottom: number } {
  return barOnTop(barRect, viewportHeight) ? { top: barRect.bottom + 8 } : { bottom: viewportHeight - barRect.top + 8 };
}

interface ChevronMenuProps {
  anchorRect: DOMRect;
  onClose: () => void;
  /** Menu width in px (optional). If omitted, the menu automatically scales to fit its content. */
  width?: number;
  /**
   * The menu's own class, kept so each popover's existing CSS still applies.
   * Must itself set `position: fixed` + `z-index: var(--z-dropdown)` (e.g. `.audio-menu`):
   * `.menu-surface` only supplies visual styling (background/shadow/radius), not positioning,
   * so without this the computed top/left/bottom offsets below are inert and the menu silently
   * renders in normal document flow instead of anchored near the trigger.
   */
  className: string;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  children: React.ReactNode;
  /**
   * Sits 8px off the `.control-bar`'s measured rect, ignoring the anchor's position; the bar being on top opens it below.
   * The bar stays out of the backdrop, so a click on it closes the menu and still acts, except on the open menu's own
   * trigger (`aria-expanded="true"`), which toggles it itself.
   */
  snapToControlBar?: boolean;
  /** Which side of the anchor the menu opens toward. Defaults to 'above' (control-bar popovers; `snapToControlBar` opens them below a top bar). */
  placement?: 'above' | 'below' | 'left';
}

/**
 * Shared scaffolding for the control-bar/chat anchored popovers: a full-screen
 * backdrop (less the bar, see `snapToControlBar`) that closes on click + a positioned menu surface that stops click
 * propagation. Each popover supplies its own `className`, and content.
 * If `width` is omitted, it will automatically measure and scale to its content.
 */
export function ChevronMenu({
  anchorRect,
  onClose,
  width,
  className,
  onMouseEnter,
  onMouseLeave,
  children,
  snapToControlBar,
  placement = 'above',
}: ChevronMenuProps): React.JSX.Element {
  useOverlay({ onClose });
  const [measuredSize, setMeasuredSize] = useState({ width: 0, height: 0 });
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (ref.current) {
      setMeasuredSize({
        width: ref.current.offsetWidth,
        height: ref.current.offsetHeight,
      });
    }
  }, [width, children]);

  const activeWidth = width !== undefined ? width : measuredSize.width;
  const isMeasuring = (width === undefined && measuredSize.width === 0) || (placement === 'left' && measuredSize.height === 0);

  const { top: computedTop, bottom: computedBottom, left } = computeChevronPosition(
    anchorRect,
    activeWidth,
    window.innerWidth,
    window.innerHeight,
    placement,
    measuredSize.height || undefined,
  );
  const bar = snapToControlBar ? document.querySelector('.control-bar') : null;
  const barRect = bar?.getBoundingClientRect();
  const snap = barRect ? snapToBar(barRect, window.innerHeight) : undefined;
  const top = snap ? ('top' in snap ? snap.top : undefined) : computedTop;
  const bottom = snap ? ('bottom' in snap ? snap.bottom : undefined) : computedBottom;
  const hole = barRect
    ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${barRect.left}px ${barRect.top}px, ${barRect.right}px ${barRect.top}px, ${barRect.right}px ${barRect.bottom}px, ${barRect.left}px ${barRect.bottom}px, ${barRect.left}px ${barRect.top}px)`
    : undefined;

  useEffect(() => {
    if (!bar) return;
    const onBarClick = (e: Event): void => {
      if (!(e.target as Element).closest('[aria-expanded="true"]')) onClose();
    };
    bar.addEventListener('click', onBarClick, true);
    bar.addEventListener('contextmenu', onBarClick, true);
    return () => {
      bar.removeEventListener('click', onBarClick, true);
      bar.removeEventListener('contextmenu', onBarClick, true);
    };
  }, [bar, onClose]);

  // Portaled to document.body so the fixed backdrop + menu escape `.main`'s
  // stacking context (z-index:1); otherwise they paint beneath the sidebar
  // (z-index:2) whenever the popover's clamped position overlaps it.
  return createPortal(
    <>
      <div className="backdrop backdrop--dropdown" style={{ clipPath: hole }} onClick={onClose} />
      <div
        ref={ref}
        className={className}
        style={{
          top,
          bottom: top === undefined ? bottom : undefined,
          left,
          width: width !== undefined ? width : 'max-content',
          visibility: isMeasuring ? 'hidden' : 'visible',
        }}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}
