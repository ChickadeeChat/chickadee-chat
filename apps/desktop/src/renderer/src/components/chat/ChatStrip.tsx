import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useWheelScrollX } from '../../hooks/useWheelScrollX';

interface ChatStripProps {
  /** The row's own class, beside `.chat-strip`. */
  className: string;
  icon: React.ReactNode;
  /** Shown while the names fit beside it; the first thing to go when they don't. */
  label: string;
  /** The names (and anything after them) scroll sideways inside their own track, with edge fades. */
  scroll?: boolean;
  role?: string;
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>;
  /** Changes whenever the names change, so the fit is judged again. */
  contentKey: string;
  children: React.ReactNode;
}

/**
 * How much wider the row would need to be for nothing to give way: what overflows
 * the row or its track, plus what each `[data-fit]` name has truncated away.
 */
function shortfall(strip: HTMLElement): number {
  const over = (el: Element): number => Math.max(0, el.scrollWidth - el.clientWidth);
  let total = over(strip);
  for (const el of strip.querySelectorAll('.chat-strip__track, [data-fit]')) total += over(el);
  return total;
}

/**
 * One row of the composer's dock: icon, label, then the names. The label drops
 * before any name truncates, and comes back once the row is wide enough for both.
 */
export function ChatStrip({ className, icon, label, scroll, role, onContextMenu, contentKey, children }: ChatStripProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  // The row's width at which the label last stopped fitting, plus what it lacked then.
  const needRef = useRef(0);
  const keyRef = useRef(contentKey);
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const wheelRef = useWheelScrollX();

  const fit = useCallback((): void => {
    const el = ref.current;
    if (!el) return;
    const lack = shortfall(el);
    // A sub-pixel rounding is not a name being cut.
    if (lack <= 1) return;
    needRef.current = el.clientWidth + lack;
    setCompact(true);
  }, []);

  // Before paint, so the label never flashes: new names are judged with the label back.
  useLayoutEffect(() => {
    if (keyRef.current !== contentKey) {
      keyRef.current = contentKey;
      if (compact) {
        setCompact(false);
        return;
      }
    }
    if (!compact) fit();
  }, [contentKey, compact, fit]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!ref.current) return;
      // Synchronous, so a narrowing drag never paints the label it is about to drop.
      if (!compactRef.current) flushSync(fit);
      else if (el.clientWidth >= needRef.current) flushSync(() => setCompact(false));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fit]);

  return (
    <div ref={ref} className={`chat-strip ${className}`} role={role} aria-label={label} onContextMenu={onContextMenu}>
      {icon}
      {!compact && <span className="chat-strip__label">{label}</span>}
      {scroll ? (
        <div className="chat-strip__scroll edge-fade edge-fade--x">
          <div ref={wheelRef} className="chat-strip__track edge-fade__scroll">
            {children}
          </div>
        </div>
      ) : (
        children
      )}
    </div>
  );
}
