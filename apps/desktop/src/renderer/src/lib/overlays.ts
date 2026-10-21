import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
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
}

const stack: Entry[] = [];
const listeners = new Set<() => void>();
let appliedWidth = 0;

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  // A listener registered later on window (fill screen) must not see an Escape an overlay owns.
  e.stopImmediatePropagation();
  stack[stack.length - 1]?.onClose?.();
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
  return () => {
    stack.splice(stack.indexOf(entry), 1);
    if (stack.length === 0) window.removeEventListener('keydown', onKeyDown);
    publish();
    for (const l of listeners) l();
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
}: { dockWidth?: number; onClose?: () => void; active?: boolean } = {}): void {
  const entry = useRef<Entry>({ dockWidth, onClose });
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
