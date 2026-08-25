/**
 * Geometry for the side panels (room chat, soundboard).
 *
 *   [ sidebar ][ room ][ chat? ][ soundboard? ]
 *
 * One rule covers both modes: **a side panel is a fixed-width column, and every
 * divider shifts width between the two things it sits between.** Nothing else
 * moves — not the window, not the other panel.
 *
 * - Panels never grow with the window (`flex-grow: 0`). Maximizing gives all of
 *   the extra width to the room, which is the elastic column.
 * - Opening a panel widens the window by exactly that panel's width, so the room
 *   and any other panel keep the size they had.
 * - The compact dock has no room, so there the OUTERMOST panel is the elastic
 *   one and the dock's own edge resizes it.
 *
 * Every function is pure and takes plain numbers — the hook and the CSS own the
 * DOM. All values are CSS pixels; App converts at the IPC boundary, since
 * `uiScale` is a `setZoomFactor` and main works in window pixels.
 */

/** Width a panel opens at before the user has ever resized it. */
export const PANEL_DEFAULT_WIDTH = 280;
/** A panel's outer margin. The seam facing the room is already reserved by
 *  .grid/.presentation's own padding, so it is counted once per panel.
 *  Hand-synced with PANEL_GUTTER_PX in main/windowSize.ts and the panel margins
 *  in styles.css. */
export const PANEL_GUTTER_PX = 12;
/** Narrowest a panel may be dragged to. Mirrored by `min-width` in styles.css,
 *  and by PANEL_MIN_WIDTH in main/windowSize.ts, which budgets the window's and
 *  the dock's minimum widths from it. */
export const PANEL_MIN_WIDTH = 210;
export const PANEL_MAX_WIDTH = 560;
/** Narrowest the room may be squeezed to by a divider drag. Not a CSS floor —
 *  just the point where dragging a panel wider stops. */
export const MIN_ROOM_WIDTH = 320;

export function clampPanelWidth(px: number): number {
  // A corrupt or missing value falls back to the DEFAULT, not the floor: an
  // unreadable setting means "we don't know", and answering that with the
  // narrowest panel allowed would silently shrink a panel nobody touched.
  if (!Number.isFinite(px)) return PANEL_DEFAULT_WIDTH;
  return Math.round(Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, px)));
}

/** What a panel costs the window: its own width plus its gutter. */
export function panelOuterWidth(px: number): number {
  return clampPanelWidth(px) + PANEL_GUTTER_PX;
}

/**
 * Total width the compact dock needs for a sidebar and its panels.
 *
 * `panelsTotalPx` carries ONE gutter per panel, which is exactly right in full
 * view: the gap on a panel's inner side is paid for by whatever sits there, and
 * for the first panel that is the room's own padding. The dock has no room, so
 * it owes that one extra gutter itself — the `padding` on
 * `.app--compact-panels .content-area`. Forget it and the dock lands 12px short
 * of its contents, which silently squeezes the panels below their minimum.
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
 * The dock's width and the range its edge may be dragged through.
 *
 * The range has to be derived from the ACTUAL panels, not from a static "n
 * panels at their minimum": only the outermost panel is elastic here, so a dock
 * floor that assumed every panel could shrink would let the edge drag past what
 * the inner ones need and squeeze them below their own minimum — which is the
 * coupling ("I can only shrink one by growing the other") this layout exists to
 * remove.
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
 * The two panels left-to-right, whatever is open. Each panel picks its own side,
 * and `swapped` orders the pair WITHIN a side — the two side settings alone
 * cannot express that, since with one panel on each side there is nothing to
 * reorder, and `swapped` is correspondingly ignored (and disabled in Settings)
 * once the sides differ.
 *
 * Open state is deliberately not a factor: the title-bar toggles follow this
 * order and exist for a closed panel too, so both readers share one rule.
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
  /** How many are open — drives the window's minimum and the dock's bounds. */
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
