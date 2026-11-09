import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { setOverlayWidth } from './panelLayout';

/**
 * Every open overlay (modal, Settings window, menu, lightbox) joins one stack in mount order.
 * While it holds anything, the shell's bare keys (F, F11, `/`, Ctrl+,) belong to the overlays,
 * Escape closes only the TOP entry, and the compact dock is as wide as the widest entry needs
 * (the window widens and snaps back, rather than leave compact mode and re-decode the room behind).
 */

// CSS px: the panel's own width plus `.backdrop--scrim`'s gutter on both sides.
// Mirrors styles/modals.css; shellGeometry.css.test.ts pins the modal ones if a max-width moves.
const SCRIM_GUTTER_PX = 24;
export const DOCK_MODAL = 420 + 2 * SCRIM_GUTTER_PX;
export const DOCK_WIDE_MODAL = 780 + 2 * SCRIM_GUTTER_PX;
export const DOCK_ROOM_MODAL = 560 + 2 * SCRIM_GUTTER_PX;
/** The settings panel spans a window this narrow; 960 keeps its card grid at two columns. */
export const DOCK_SETTINGS = 960;

interface Entry {
  /** Each overlay asks for its OWN width, since one number sized for Settings left a 420px dialog in half a screen of scrim; 0 fits the dock (menus, and a file offer, which arrives unasked and must not move the window). */
  dockWidth: number;
  /** Absent: the entry reserves the keys but ignores Escape. */
  onClose?: () => void;
  /** A dialog's frame (tabIndex -1): focus moves into it, Tab wraps inside it, and goes back on close. Absent for menus, which rove their own. */
  root?: RefObject<HTMLElement | null>;
}

const stack: Entry[] = [];
const listeners = new Set<() => void>();
let appliedWidth = 0;

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** At either end Tab and Shift+Tab wrap, and focus that got out comes back in, rather than walking the app behind. */
function wrapTab(root: HTMLElement, e: KeyboardEvent): void {
  // checkVisibility drops what CSS hides (jsdom has none).
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !(el as HTMLButtonElement).disabled && !el.closest('[inert]') && (el.checkVisibility?.() ?? true),
  );
  const first = items[0];
  const last = items.at(-1);
  const active = document.activeElement;
  const to = !first || !last
    ? root
    : !root.contains(active)
      ? (e.shiftKey ? last : first)
      : e.shiftKey && (active === first || active === root)
        ? last
        : !e.shiftKey && active === last
          ? first
          : null;
  if (!to) return;
  e.preventDefault();
  to.focus();
}

function onKeyDown(e: KeyboardEvent): void {
  const top = stack[stack.length - 1];
  if (e.key === 'Tab') {
    const root = top?.root?.current;
    // A field that already took the Tab (an autocomplete) keeps it.
    if (root && !e.defaultPrevented) wrapTab(root, e);
    return;
  }
  if (e.key !== 'Escape') return;
  // A listener registered later on window (fill screen) must not see an Escape an overlay owns.
  e.stopImmediatePropagation();
  top?.onClose?.();
}

function publish(): void {
  const width = stack.reduce((max, entry) => Math.max(max, entry.dockWidth), 0);
  if (width !== appliedWidth) {
    appliedWidth = width;
    setOverlayWidth(width);
  }
}

function join(entry: Entry): () => void {
  if (stack.length === 0) window.addEventListener('keydown', onKeyDown);
  stack.push(entry);
  publish();
  for (const l of listeners) l();
  const root = entry.root?.current;
  const opener = document.activeElement;
  // Not off a field the dialog focused itself (autoFocus runs before this layout effect).
  if (root && !root.contains(opener)) root.focus({ preventScroll: true });
  return () => {
    stack.splice(stack.indexOf(entry), 1);
    if (stack.length === 0) window.removeEventListener('keydown', onKeyDown);
    publish();
    for (const l of listeners) l();
    // Still attached here: React runs this before it removes the frame. A scrim click leaves the body focused.
    const active = document.activeElement;
    const ownsFocus = !active || active === document.body || !!root?.contains(active);
    if (root && ownsFocus && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  };
}

/**
 * Joins the stack while `active`; the place in it is fixed at joining, however often the caller re-renders.
 * Layout effects run child-first, so an overlay mounted in the same commit as its parent would sit under it.
 */
export function useOverlay({
  dockWidth = 0,
  onClose,
  active = true,
  root,
}: { dockWidth?: number; onClose?: () => void; active?: boolean; root?: RefObject<HTMLElement | null> } = {}): void {
  const entry = useRef<Entry>({ dockWidth, onClose, root });
  entry.current.onClose = onClose;
  entry.current.dockWidth = dockWidth;
  useLayoutEffect(() => (active ? join(entry.current) : undefined), [active]);
  useLayoutEffect(publish, [dockWidth]);
}

/** For handlers: whether any overlay is open right now. */
export function overlayOpen(): boolean {
  return stack.length > 0;
}

/** For render: re-renders only when the stack goes empty or non-empty. */
export function useOverlayOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    overlayOpen,
  );
}
