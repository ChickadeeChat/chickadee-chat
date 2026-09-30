/**
 * Geometry for the sidebar and the side panels (room chat, soundboard).
 *
 *   [ sidebar ][ room ][ chat? ][ soundboard? ]
 *
 * One rule covers both modes: **a side panel is a fixed-width column, and the
 * elastic column pays for everything else.** A divider shifts width between the
 * two things it sits between; nothing else moves.
 *
 * - Full view: the room is elastic. Panels never grow with the window
 *   (`flex-grow: 0`), and opening one takes its width from the room; the window
 *   never moves. When the window is too narrow the room holds MIN_ROOM_WIDTH and
 *   the panels compress instead, without touching their stored widths.
 * - Compact dock: there is no room, so opening a panel widens the window by that
 *   panel's width, and the OUTERMOST panel is the elastic one that the dock's own
 *   edge resizes.
 *
 * Every function is pure and takes plain numbers — the hook and the CSS own the
 * DOM. All values are CSS pixels; App converts at the IPC boundary, since
 * `uiScale` is a `setZoomFactor` and main works in window pixels.
 */

import { MIN_ROOM_WIDTH, PANEL_GUTTER_PX, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH } from '@chickadee/shared';

export const PANEL_DEFAULT_WIDTH = 280;

/** The full sidebar at scale 1.0; `sidebarWidthScale` multiplies it up to 2.0. */
export const SIDEBAR_BASE_WIDTH = 280;
const SIDEBAR_MAX_SCALE = 2;

/** The mini rail: a 48px room row plus var(--s-3) either side, which the rail's CSS is built on. */
export const SIDEBAR_MINI_WIDTH = 72;

export function sidebarWidthFor(scale: number, rail: boolean): number {
  if (rail) return SIDEBAR_MINI_WIDTH;
  // Clamped here because an imported backup may carry any number.
  const s = Number.isFinite(scale) ? Math.max(1, Math.min(SIDEBAR_MAX_SCALE, scale)) : 1;
  return SIDEBAR_BASE_WIDTH * s;
}

export type SidebarDrag = { mini: true } | { mini: false; scale: number };

/**
 * Where a drag of the sidebar's edge to `width` lands. Below the midpoint
 * between the rail and the full floor it snaps to the rail, so no width in
 * between is ever shown; otherwise the full sidebar follows, from its floor up
 * to its own cap or `maxWidth` (the CSS cap in a small window), whichever is less.
 */
export function resolveSidebarDrag(width: number, maxWidth: number, allowMini: boolean): SidebarDrag {
  if (allowMini && width < (SIDEBAR_MINI_WIDTH + SIDEBAR_BASE_WIDTH) / 2) return { mini: true };
  const cap = Math.max(SIDEBAR_BASE_WIDTH, Math.min(SIDEBAR_BASE_WIDTH * SIDEBAR_MAX_SCALE, maxWidth));
  return { mini: false, scale: Math.max(SIDEBAR_BASE_WIDTH, Math.min(cap, width)) / SIDEBAR_BASE_WIDTH };
}

export function clampPanelWidth(px: number): number {
  // A corrupt or missing value falls back to the DEFAULT, not the floor: an
  // unreadable setting means "we don't know", and answering that with the
  // narrowest panel allowed would silently shrink a panel nobody touched.
  if (!Number.isFinite(px)) return PANEL_DEFAULT_WIDTH;
  // Unrounded: above 100% UI Scale a whole CSS px cannot land on every window width, so a dock edge would round-trip 1px off.
  return Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, px));
}

/** What a panel costs the window: its own width plus its gutter. */
export function panelOuterWidth(px: number): number {
  return clampPanelWidth(px) + PANEL_GUTTER_PX;
}

/**
 * `panelsTotalPx` carries ONE gutter per panel, right in full view because a
 * panel's inner gap is paid for by whatever sits there — the room's padding, for
 * the first panel. The dock has no room, so it owes that extra gutter itself.
 * Forget it and the dock lands 12px short and squeezes the panels.
 */
export function dockWidthFor(sidebarWidth: number, panelsTotalPx: number): number {
  return sidebarWidth + panelsTotalPx + PANEL_GUTTER_PX;
}

export interface DockBounds {
  width: number;
  min: number;
  max: number;
}

/**
 * The range is derived from the ACTUAL panels, not a static "n panels at their
 * minimum": only the OUTERMOST panel is elastic, so a floor assuming every panel
 * could shrink lets the edge drag past what the inner ones need — the very
 * coupling this layout exists to remove.
 */
export function computeDockBounds(input: {
  sidebarWidth: number;
  /** Outer widths (gutter included) of the panels INSIDE the outermost one. */
  innerPanelsWidth: number;
  outermostWidth: number;
}): DockBounds {
  const fixed = input.sidebarWidth + input.innerPanelsWidth;
  return {
    width: dockWidthFor(fixed, panelOuterWidth(input.outermostWidth)),
    min: dockWidthFor(fixed, panelOuterWidth(PANEL_MIN_WIDTH)),
    max: dockWidthFor(fixed, panelOuterWidth(PANEL_MAX_WIDTH)),
  };
}

export type PanelId = 'chat' | 'soundboard';
export type PanelSide = 'left' | 'right';

export interface PanelArrangement {
  /** Panels docked left of the room, in left-to-right order. */
  left: PanelId[];
  /** Panels docked right of the room, in left-to-right order. */
  right: PanelId[];
  /** Every open panel in DOM order — which, with the room hidden, is exactly
   *  the compact dock's own order. */
  order: PanelId[];
}

/**
 * `swapped` orders the pair WITHIN a side — the two side settings alone can't
 * express that, and it is correspondingly ignored once the sides differ.
 *
 * Open state is deliberately NOT a factor: the title-bar toggles follow this same
 * order and exist for a closed panel too.
 */
export function orderPanels(input: {
  chatSide: PanelSide;
  soundboardSide: PanelSide;
  swapped: boolean;
}): PanelId[] {
  if (input.chatSide !== input.soundboardSide) {
    return input.chatSide === 'left' ? ['chat', 'soundboard'] : ['soundboard', 'chat'];
  }
  return input.swapped ? ['soundboard', 'chat'] : ['chat', 'soundboard'];
}

/**
 * Where the open panels sit, in the `orderPanels` order.
 */
export function arrangePanels(input: {
  chat: { open: boolean; side: PanelSide };
  soundboard: { open: boolean; side: PanelSide };
  swapped: boolean;
}): PanelArrangement {
  const ids = orderPanels({
    chatSide: input.chat.side,
    soundboardSide: input.soundboard.side,
    swapped: input.swapped,
  });
  const left: PanelId[] = [];
  const right: PanelId[] = [];
  for (const id of ids) {
    const panel = id === 'chat' ? input.chat : input.soundboard;
    if (!panel.open) continue;
    (panel.side === 'left' ? left : right).push(id);
  }
  return { left, right, order: [...left, ...right] };
}

/** Which side of the panel its divider sits on.
 *
 *  In full view a divider always faces the ROOM, since the room is what pays for
 *  the drag. The dock has no room: its single divider is the seam BETWEEN the
 *  two panels, owned by the outermost one, so it is always on the left there
 *  whatever side the panel is set to. */
export function dividerSideFor(input: {
  compact: boolean;
  side: PanelSide;
}): PanelSide {
  if (input.compact) return 'left';
  return input.side === 'left' ? 'right' : 'left';
}

export interface PanelLayout {
  /** Total px the open panels occupy, gutters included. */
  totalPx: number;
  /** How many are open. Drives the dock's bounds. */
  count: number;
}

export function computePanelLayout(input: {
  inRoom: boolean;
  chatOpen: boolean;
  chatPanelWidth: number;
  soundboardOpen: boolean;
  soundboardPanelWidth: number;
}): PanelLayout {
  if (!input.inRoom) return { totalPx: 0, count: 0 };
  let totalPx = 0;
  let count = 0;
  if (input.chatOpen) {
    totalPx += panelOuterWidth(input.chatPanelWidth);
    count += 1;
  }
  if (input.soundboardOpen) {
    totalPx += panelOuterWidth(input.soundboardPanelWidth);
    count += 1;
  }
  return { totalPx, count };
}

/**
 * A drag on the divider between the elastic ROOM and a panel. Only the panel's
 * width changes — the room is the flex column, so it absorbs the difference on
 * its own and the window never moves.
 *
 * `deltaPx` is already oriented so positive grows the panel. `roomWidth` is the
 * room's width when the drag STARTED, which is what bounds how far the panel can
 * grow before the room would be squeezed past its floor.
 */
export function resolveRoomDivider(input: {
  startPanelWidth: number;
  deltaPx: number;
  roomWidth: number;
}): number {
  const start = clampPanelWidth(input.startPanelWidth);
  const headroom = Math.max(0, input.roomWidth - MIN_ROOM_WIDTH);
  return clampPanelWidth(Math.min(start + input.deltaPx, start + headroom));
}

/**
 * A drag on the divider BETWEEN two adjacent panels: it shifts width from one to
 * the other and CONSERVES their total, so neither the room nor the window moves.
 *
 * `deltaPx` positive grows the LEFT panel. Both sides are clamped together —
 * whichever limit is reached first stops the drag — because a one-sided clamp
 * would change the pair's total and make the room jump.
 */
export function resolveBalanceDivider(input: {
  startLeftWidth: number;
  startRightWidth: number;
  deltaPx: number;
}): { leftWidth: number; rightWidth: number } {
  const left = clampPanelWidth(input.startLeftWidth);
  const right = clampPanelWidth(input.startRightWidth);
  const maxGrow = Math.min(PANEL_MAX_WIDTH - left, right - PANEL_MIN_WIDTH);
  const maxShrink = Math.min(left - PANEL_MIN_WIDTH, PANEL_MAX_WIDTH - right);
  const applied = Math.round(Math.max(-maxShrink, Math.min(maxGrow, input.deltaPx)));
  return { leftWidth: left + applied, rightWidth: right - applied };
}

/**
 * The compact dock's own edge was dragged. There is no room to absorb it, so the
 * OUTERMOST panel is the elastic one and takes the whole change; every other
 * column keeps its width.
 *
 * Returns the outermost panel's new width. The dock is `sidebar + panels`, so
 * inverting that is exact — no DOM measurement, and nothing to drift.
 */
export function resolveDockEdge(input: {
  dockWidth: number;
  sidebarWidth: number;
  /** Outer widths (gutter included) of the panels INSIDE the outermost one. */
  innerPanelsWidth: number;
}): number {
  // The exact inverse of dockWidthFor: two gutters come off — the outermost
  // panel's own, and the one the dock owes for its first panel's inner edge.
  return clampPanelWidth(
    input.dockWidth - input.sidebarWidth - input.innerPanelsWidth - 2 * PANEL_GUTTER_PX,
  );
}
