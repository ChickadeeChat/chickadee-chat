import { useLayoutEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Clamp a cursor-anchored menu so it stays fully on screen.
 *
 * Pure (viewport dims passed in) so it's unit-testable in node, mirroring
 * `computeChevronPosition`. Unlike that one this doesn't centre on an anchor —
 * a context menu hangs down-right from the cursor and only flips when there
 * isn't room, which is the platform convention everywhere.
 */
export function computeContextMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
): { left: number; top: number } {
  // Prefer down-right; flip to the other side of the cursor if it wouldn't fit,
  // then clamp so a menu taller than the viewport still starts on screen.
  const left = x + width + margin > viewportWidth ? Math.max(margin, x - width) : x;
  const top = y + height + margin > viewportHeight ? Math.max(margin, y - height) : y;
  return {
    left: Math.max(margin, Math.min(left, viewportWidth - width - margin)),
    top: Math.max(margin, Math.min(top, viewportHeight - height - margin)),
  };
}

interface AnchorSource {
  clientX: number;
  clientY: number;
  currentTarget: {
    getBoundingClientRect(): { left: number; top: number; right: number; bottom: number };
  };
}

/**
 * The point a `contextmenu` event should hang its menu from.
 *
 * Shift+F10 and the Menu key fire a real `contextmenu` event, but its
 * coordinates describe no pointer — so taking `clientX/clientY` verbatim drops
 * the menu in the viewport's top-left, disconnected from the row that opened it.
 * Rather than sniff for a keyboard event (Chromium's choice of coordinates there
 * is not specified, and `button` differs across engines), this tests the ONE
 * thing that is always true of a right-click: its point lies within the element
 * it fired on. Anything else falls back to the element's bottom-left corner, the
 * platform convention for a keyboard-invoked menu — and `computeContextMenuPosition`
 * still clamps whatever comes out.
 */
export function contextMenuAnchor(e: AnchorSource): { x: number; y: number } {
  const r = e.currentTarget.getBoundingClientRect();
  const inside =
    e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  return inside ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom };
}

/** Wraps at both ends, so a menu is a loop however it was entered. */
const ARROW_KEYS: Record<string, ((from: number, n: number) => number) | undefined> = {
  ArrowDown: (from, n) => (from + 1) % n,
  ArrowUp: (from, n) => (from <= 0 ? n - 1 : from - 1),
  Home: () => 0,
  End: (_from, n) => n - 1,
};

interface ContextMenuProps {
  /** Cursor position the menu hangs from. */
  x: number;
  y: number;
  onClose: () => void;
  /** Layer above a modal (`--z-nested`) instead of at `--z-dropdown`, which sits under Settings. */
  nested?: boolean;
  /** Fits its items instead of holding the shared minimum width: for a one- or two-item menu. */
  compact?: boolean;
  children: React.ReactNode;
}

/**
 * Shared scaffolding for cursor-anchored right-click menus: a full-screen
 * backdrop that closes on click AND on a second right-click (preventDefault'd,
 * so the native Electron menu never appears) around a positioned menu surface.
 *
 * `UserContextMenu` and `RoomContextMenu` were two hand-copies of this block and
 * now both build on it, which also gets them two things neither had:
 *
 * - **Viewport clamping.** Both wrote the raw `clientX/clientY` into inline
 *   `left`/`top`, so a menu opened near the bottom or right edge ran off screen.
 *   That's routine for a chat message (the newest messages sit at the panel's
 *   bottom edge, which is exactly where you right-click).
 * - **Escape to close**, via focus on the menu root, where it stops: no
 *   window-level listener ever sees it.
 */
export function ContextMenu({ x, y, onClose, nested = false, compact = false, children }: ContextMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  // Hidden for the first frame so the menu can be measured before it's placed —
  // its height depends on how many items the caller rendered.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos(computeContextMenuPosition(x, y, width, height, window.innerWidth, window.innerHeight));
    el.focus();
  }, [x, y]);

  return (
    <div
      className={`backdrop ${nested ? 'backdrop--nested' : 'backdrop--dropdown'}`}
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        ref={menuRef}
        className={`ctx-menu menu-surface${compact ? ' ctx-menu--compact' : ''}`}
        style={{
          left: pos?.left ?? x,
          top: pos?.top ?? y,
          visibility: pos ? 'visible' : 'hidden',
        }}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          const nav = ARROW_KEYS[e.key];
          // A slider in the menu owns its arrow keys.
          if (!nav || e.target instanceof HTMLInputElement) return;
          // Focus starts on the menu root, not an item, so a mouse user gets no
          // focus ring and Enter can't fire an item nobody chose. That is also
          // why `from` is -1 until an item is focused: the first ArrowDown lands
          // on the first item and the first ArrowUp on the last.
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
          );
          if (items.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          const from = items.indexOf(document.activeElement as HTMLButtonElement);
          items[nav(from, items.length)]?.focus();
        }}
      >
        {children}
      </div>
    </div>
  );
}

interface MenuSwitchItemProps {
  icon: LucideIcon;
  label: string;
  on: boolean;
  onToggle: () => void;
  title?: string;
}

/**
 * A menu row with an on/off switch. Unlike an action it leaves the menu open:
 * the switch shows the change in place, so its caller must pass live state.
 */
export function MenuSwitchItem({ icon: Icon, label, on, onToggle, title }: MenuSwitchItemProps): React.JSX.Element {
  return (
    <button className="menu-item" role="menuitemcheckbox" aria-checked={on} title={title} onClick={onToggle}>
      <Icon size={14} />
      {label}
      <span className={`switch menu-item__switch${on ? ' switch--on' : ''}`} aria-hidden="true">
        <span className="switch__knob" />
      </span>
    </button>
  );
}
