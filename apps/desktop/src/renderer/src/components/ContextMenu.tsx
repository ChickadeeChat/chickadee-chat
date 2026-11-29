import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { useOverlay } from '../lib/overlays';

/**
 * Clamp a cursor-anchored menu so it stays fully on screen.
 *
 * Pure (viewport dims passed in) so it's unit-testable in node, mirroring
 * `computeChevronPosition`. Unlike that one this doesn't centre on an anchor:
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
  flipY = y,
): { left: number; top: number } {
  // Prefer down-right; flip to the other side of the cursor if it wouldn't fit,
  // then clamp so a menu taller than the viewport still starts on screen.
  const left = x + width + margin > viewportWidth ? Math.max(margin, x - width) : x;
  const top = y + height + margin > viewportHeight ? Math.max(margin, flipY - height) : y;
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
 * coordinates describe no pointer, so taking `clientX/clientY` verbatim drops
 * the menu in the viewport's top-left, disconnected from the row that opened it.
 * Rather than sniff for a keyboard event (Chromium's choice of coordinates there
 * is not specified, and `button` differs across engines), this tests the ONE
 * thing that is always true of a right-click: its point lies within the element
 * it fired on. Anything else falls back to the element's bottom-left corner, the
 * platform convention for a keyboard-invoked menu, and `computeContextMenuPosition`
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

function roveFocus(e: React.KeyboardEvent<HTMLElement>, selector: string): void {
  const nav = ARROW_KEYS[e.key];
  // A slider in the menu owns its arrow keys.
  if (!nav || e.target instanceof HTMLInputElement) return;
  // Focus starts on the menu root, not an item, so a mouse user gets no
  // focus ring and Enter can't fire an item nobody chose. That is also
  // why `from` is -1 until an item is focused: the first ArrowDown lands
  // on the first item and the first ArrowUp on the last.
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(selector));
  if (items.length === 0) return;
  e.preventDefault();
  e.stopPropagation();
  const from = items.indexOf(document.activeElement as HTMLButtonElement);
  items[nav(from, items.length)]?.focus();
}

const FLYOUT_GAP = 4;
/** ms a pointer may rest on another row while headed for the open flyout before that row takes over. */
const AIM_STALL_MS = 80;

interface Point {
  x: number;
  y: number;
}

/**
 * Viewport coordinates for a flyout beside its row: right, else left. Where neither
 * fits (the dock) it pins to the right edge and sits below or above the row, because
 * it opens without delay and must never appear under the pointer, where a second
 * click would land on one of its rows.
 */
export function computeFlyoutPosition(
  row: { left: number; top: number; right: number; bottom: number },
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
): { left: number; top: number } {
  let left = row.right + FLYOUT_GAP;
  let top = row.top;
  if (left + width + margin > viewportWidth) {
    const flipped = row.left - FLYOUT_GAP - width;
    if (flipped >= margin) {
      left = flipped;
    } else {
      left = Math.max(margin, viewportWidth - width - margin);
      top = row.bottom + height + margin <= viewportHeight ? row.bottom : row.top - height;
    }
  }
  return { left, top: Math.max(margin, Math.min(top, viewportHeight - height - margin)) };
}

/**
 * Whether the pointer is inside the triangle from `apex`, its last point on the open
 * row or flyout, to the flyout's near edge: the path a move into the flyout takes.
 * Straight up or down falls outside it, so a move to a sibling row switches at once.
 */
export function headedForFlyout(
  apex: Point,
  pointer: Point,
  flyout: { left: number; top: number; right: number; bottom: number },
): boolean {
  if (apex.x > flyout.left && apex.x < flyout.right) return false;
  const edgeX = apex.x <= flyout.left ? flyout.left : flyout.right;
  const t = (pointer.x - apex.x) / (edgeX - apex.x);
  if (!(t > 0 && t <= 1)) return false;
  return pointer.y >= apex.y + t * (flyout.top - apex.y) && pointer.y <= apex.y + t * (flyout.bottom - apex.y);
}

type OpenSubmenu = [string | null, React.Dispatch<React.SetStateAction<string | null>>];

const OpenSubmenuContext = createContext<OpenSubmenu>([null, () => {}]);

interface ContextMenuProps {
  /** Cursor position the menu hangs from. */
  x: number;
  y: number;
  /** Where a flipped-up menu ends: a menu button's top, so the menu never opens over the button and its pointer. */
  flipY?: number;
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
 * - **Escape to close**, from the overlay stack (`useOverlay`).
 */
export function ContextMenu({ x, y, flipY, onClose, nested = false, compact = false, children }: ContextMenuProps): React.JSX.Element {
  useOverlay({ onClose });
  const menuRef = useRef<HTMLDivElement>(null);
  // Hidden for the first frame so the menu can be measured before it's placed:
  // its height depends on how many items the caller rendered.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const openSubmenu = useState<string | null>(null);
  const [openSub, setOpenSub] = openSubmenu;
  const apex = useRef<Point | null>(null);
  const stall = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(stall.current), []);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos(computeContextMenuPosition(x, y, width, height, window.innerWidth, window.innerHeight, undefined, flipY));
    el.focus();
  }, [x, y, flipY]);

  const switchSub = (next: string | null): void => {
    window.clearTimeout(stall.current);
    apex.current = null;
    setOpenSub(next);
  };

  const trackPointer = (e: React.MouseEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement;
    // The gaps between rows and the dividers belong to no row.
    if (target === e.currentTarget || target.tagName === 'HR') return;
    const pointer = { x: e.clientX, y: e.clientY };
    const hovered = target.closest('.ctx-sub__panel')
      ? openSub
      : (target.closest<HTMLElement>('.ctx-sub')?.dataset.sub ?? null);
    if (hovered === openSub) {
      window.clearTimeout(stall.current);
      apex.current = pointer;
      return;
    }
    const flyout = e.currentTarget.querySelector('.ctx-sub__panel')?.getBoundingClientRect();
    if (apex.current && flyout && headedForFlyout(apex.current, pointer, flyout)) {
      window.clearTimeout(stall.current);
      stall.current = window.setTimeout(() => switchSub(hovered), AIM_STALL_MS);
    } else {
      switchSub(hovered);
    }
  };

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
        onKeyDown={(e) => roveFocus(e, 'button:not(:disabled):not(.ctx-sub__panel button)')}
        onMouseMove={openSub === null ? undefined : trackPointer}
        onMouseLeave={() => window.clearTimeout(stall.current)}
      >
        <OpenSubmenuContext.Provider value={openSubmenu}>{children}</OpenSubmenuContext.Provider>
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

interface MenuSubmenuProps {
  icon: LucideIcon;
  label: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * A row that opens a flyout of more rows on hover, click or ArrowRight. Its `ContextMenu`
 * holds which one is open, so opening one replaces the other and `trackPointer` decides
 * when the pointer's row takes over; hovering opens one only while none is open.
 */
export function MenuSubmenu({ icon: Icon, label, className, children }: MenuSubmenuProps): React.JSX.Element {
  const id = useId();
  const [openSub, setOpenSub] = useContext(OpenSubmenuContext);
  const open = openSub === id;
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);

  const focusFirstItem = (): void => panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();

  const openFromKeyboard = (): void => {
    if (open) {
      focusFirstItem();
      return;
    }
    focusFirst.current = true;
    setOpenSub(id);
  };

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const panel = panelRef.current;
    if (!open || !wrap || !panel) return;
    const row = wrap.getBoundingClientRect();
    const at = computeFlyoutPosition(row, panel.offsetWidth, panel.offsetHeight, window.innerWidth, window.innerHeight);
    // Written directly, so placing it costs no second render.
    panel.style.left = `${at.left - row.left}px`;
    panel.style.top = `${at.top - row.top}px`;
    if (focusFirst.current) focusFirstItem();
    focusFirst.current = false;
  }, [open]);

  return (
    <div className="ctx-sub" data-sub={id} ref={wrapRef} onMouseEnter={() => setOpenSub((current) => current ?? id)}>
      <button
        ref={triggerRef}
        className={`menu-item${className ? ' ' + className : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          if (e.detail === 0) openFromKeyboard();
          else setOpenSub(id);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') openFromKeyboard();
        }}
      >
        <Icon size={14} />
        {label}
        <ChevronRight size={14} className="ctx-sub__chevron" />
      </button>
      {open && (
        <div
          ref={panelRef}
          role="menu"
          className="ctx-sub__panel menu-surface"
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'Escape') {
              e.stopPropagation();
              setOpenSub(null);
              triggerRef.current?.focus();
              return;
            }
            roveFocus(e, 'button:not(:disabled)');
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
