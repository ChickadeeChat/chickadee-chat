import { DEFAULT_SPLIT_RATIO, PANEL_GUTTER_PX, clampSplitRatio, type PanelColumn, type PanelId } from '@chickadee/shared';

/** `column-before`/`after` place the dragged panel as its own column beside the target's, in stored (stage-outward) order; `tab-move` reorders a tab within its own group. */
export type BentoDropAction = 'split-top' | 'split-bottom' | 'tab-merge' | 'column-before' | 'column-after' | 'tab-move';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DropTargetResult {
  action: BentoDropAction;
  ghostRect: Rect;
  targetPanel: PanelId;
}

/** `auto` marks the transient tab group a too-narrow window makes; it is not in the stored list. */
export type VisibleColumn = PanelColumn & { index: number; owner: PanelId; auto?: true };

/**
 * Resolves drop zone based on mouse pointer and target bounding rectangle:
 * the outer quarters place it side by side; in between, top 30% split-top,
 * centre 40% tab-merge, bottom 30% split-bottom. A `blocked` action (a no-op
 * here) gives its area away: a side band to the vertical zones, a vertical zone
 * to the other two, which then take half each.
 * The ghost is the tile-to-be inside `columnRect`, the whole column the result
 * will fill: a half is that column less half the gutter.
 * `mirrored` (sidebar on the right) flips which screen band is `column-before`,
 * since stored order runs stage-outward; the ghost stays on the band hovered.
 */
export function resolveDropTarget(
  pointer: { x: number; y: number },
  targetRect: Rect,
  targetPanel: PanelId,
  blocked: BentoDropAction[] = [],
  columnRect: Rect = targetRect,
  mirrored = false,
): DropTargetResult | null {
  if (targetRect.width <= 0 || targetRect.height <= 0) return null;

  const relX = (pointer.x - targetRect.left) / targetRect.width;
  const relY = (pointer.y - targetRect.top) / targetRect.height;

  // Pointer must be inside or near the target box (within 5% margin)
  if (relX < -0.05 || relX > 1.05 || relY < -0.05 || relY > 1.05) return null;

  const band = relX < 0.25 ? 'left' : relX > 0.75 ? 'right' : null;
  const side = band && ((band === 'left') !== mirrored ? 'column-before' : 'column-after');
  if (band && side && !blocked.includes(side)) {
    const halfW = Math.round(columnRect.width * 0.5);
    const left = band === 'left' ? columnRect.left : columnRect.left + columnRect.width - halfW;
    const gap = PANEL_GUTTER_PX / 2;
    return {
      action: side,
      targetPanel,
      ghostRect: { ...columnRect, left: band === 'right' ? left + gap : left, width: halfW - gap },
    };
  }

  const zones = (['split-top', 'tab-merge', 'split-bottom'] as const).filter((a) => !blocked.includes(a));
  const bounds = zones.length === 3 ? [0.3, 0.7] : [0.5];
  const action = zones[bounds.filter((b) => relY >= b).length];

  const halfH = Math.round(columnRect.height * 0.5);
  const gap = PANEL_GUTTER_PX / 2;
  const ghostRect: Rect =
    action === 'split-top'
      ? { ...columnRect, height: halfH - gap }
      : action === 'split-bottom'
        ? { ...columnRect, top: columnRect.top + columnRect.height - halfH + gap, height: halfH - gap }
        : { ...columnRect };
  return { action, targetPanel, ghostRect };
}

const DROP_ACTIONS: BentoDropAction[] = ['split-top', 'tab-merge', 'split-bottom', 'column-before', 'column-after'];

export interface DropPane {
  panel: PanelId;
  rect: Rect;
  columnRect: Rect;
}

export interface DropTab {
  panel: PanelId;
  rect: Rect;
}

/**
 * The drop under `pointer` while `dragged` moves: a tab of its own stored group
 * under it (`tabs`) reorders; else `panes` in document order, the
 * first that resolves wins. The dragged pane is no target, except as the front
 * of a stored tab group on screen (`shown`), where it stands in for an open tab
 * behind it; an action that would re-create `layout` is blocked.
 */
export function hitTestDrop(
  pointer: { x: number; y: number },
  panes: DropPane[],
  layout: PanelColumn[],
  shown: VisibleColumn[],
  dragged: PanelId,
  mirrored: boolean,
  tabs: DropTab[] = [],
): DropTargetResult | null {
  const own = layout.find((col) => col.type === 'tabs' && col.tabs.includes(dragged));
  for (const tab of tabs) {
    const { left, top, width, height } = tab.rect;
    const inside = pointer.x > left && pointer.x < left + width && pointer.y > top && pointer.y < top + height;
    if (inside && tab.panel !== dragged && own?.type === 'tabs' && own.tabs.includes(tab.panel)) {
      return { action: 'tab-move', targetPanel: tab.panel, ghostRect: tab.rect };
    }
  }
  for (const pane of panes) {
    let target = pane.panel;
    if (target === dragged) {
      // The stored group keeps a closed tab, which must not become a target the drop would move it against.
      const group = shown.find((col) => col.type === 'tabs' && !col.auto && col.tabs.includes(dragged));
      const behind = group?.type === 'tabs' && group.tabs.find((t) => t !== dragged);
      if (!behind) continue;
      target = behind;
    }
    const blocked = DROP_ACTIONS.filter((a) => isNoOpDrop(layout, dragged, target, a));
    const result = resolveDropTarget(pointer, pane.rect, target, blocked, pane.columnRect, mirrored);
    if (result) return result;
  }
  return null;
}

const panelsOf = (col: PanelColumn): PanelId[] =>
  col.type === 'single' ? [col.panel] : col.type === 'split' ? [col.top, col.bottom] : col.tabs;

/**
 * The columns that show, from the stored list (which keeps closed panels in
 * place). `index` is the column's position in the stored list, so writers
 * address it; `owner`, the first open panel, sizes the column and carries its
 * frame, and is not the active tab so switching tabs never changes the width.
 */
export function visibleColumns(cols: PanelColumn[], open: Record<PanelId, boolean>): VisibleColumn[] {
  const out: VisibleColumn[] = [];
  cols.forEach((col, index) => {
    const shown = panelsOf(col).filter((p) => open[p]);
    if (shown.length === 0) return;
    if (shown.length === 1) {
      out.push({ type: 'single', panel: shown[0], index, owner: shown[0] });
    } else if (col.type === 'tabs') {
      out.push({ type: 'tabs', active: shown.includes(col.active) ? col.active : shown[0], tabs: shown, index, owner: shown[0] });
    } else {
      out.push({ ...col, index, owner: shown[0] });
    }
  });
  return out;
}

/** `shown` is on screen; `behind` is an open tab under the active one. */
export type PanelState = 'shown' | 'behind' | 'closed';

export function panelState(columns: VisibleColumn[], panel: PanelId): PanelState {
  for (const col of columns) {
    if (col.type === 'single' ? col.panel === panel : col.type === 'split' ? col.top === panel || col.bottom === panel : col.active === panel) return 'shown';
    if (col.type === 'tabs' && col.tabs.includes(panel)) return 'behind';
  }
  return 'closed';
}

/**
 * Removes a panel from a list of columns, collapsing any split or tab group that held it.
 */
export function removePanelFromColumns(columns: PanelColumn[], panel: PanelId): PanelColumn[] {
  const next: PanelColumn[] = [];
  for (const col of columns) {
    if (col.type === 'single') {
      if (col.panel !== panel) next.push(col);
    } else if (col.type === 'split') {
      if (col.top === panel) {
        next.push({ type: 'single', panel: col.bottom });
      } else if (col.bottom === panel) {
        next.push({ type: 'single', panel: col.top });
      } else {
        next.push(col);
      }
    } else {
      const remaining = col.tabs.filter((t) => t !== panel);
      if (remaining.length === 1) {
        next.push({ type: 'single', panel: remaining[0] });
      } else if (remaining.length > 1) {
        next.push({ type: 'tabs', active: col.active === panel ? remaining[0] : col.active, tabs: remaining });
      }
    }
  }
  return next;
}

/**
 * Applies a drop action when moving `dragged` relative to `target`, inside the
 * target's stored column. A tab-merge lands on the screen side the dragged
 * panel came from (`mirrored`: sidebar on the right, so stored order is reversed).
 */
export function applyDropAction(
  cols: PanelColumn[],
  dragged: PanelId,
  target: PanelId,
  action: BentoDropAction,
  mirrored = false,
): PanelColumn[] {
  if (dragged === target) return cols;

  if (action === 'tab-move') {
    return cols.map((col) => {
      if (col.type !== 'tabs' || !col.tabs.includes(dragged) || !col.tabs.includes(target)) return col;
      const tabs = col.tabs.filter((t) => t !== dragged);
      tabs.splice(col.tabs.indexOf(target), 0, dragged);
      return { ...col, tabs, active: dragged };
    });
  }

  const at = (panel: PanelId): number => cols.findIndex((col) => panelsOf(col).includes(panel));
  const from = cols[at(dragged)];
  const before = at(dragged) === at(target) ? from?.type === 'split' && from.top === dragged : (at(dragged) < at(target)) !== mirrored;
  const rest = removePanelFromColumns(cols, dragged);
  if (action === 'column-before' || action === 'column-after') {
    const index = rest.findIndex((col) => panelsOf(col).includes(target)) + (action === 'column-after' ? 1 : 0);
    return [...rest.slice(0, index), { type: 'single', panel: dragged }, ...rest.slice(index)];
  }
  return rest.map((col) => {
    if (col.type === 'single' && col.panel === target) {
      if (action === 'split-top') return { type: 'split', ratio: DEFAULT_SPLIT_RATIO, top: dragged, bottom: target };
      if (action === 'split-bottom') return { type: 'split', ratio: DEFAULT_SPLIT_RATIO, top: target, bottom: dragged };
      return { type: 'tabs', active: dragged, tabs: before ? [dragged, target] : [target, dragged] };
    }
    if (col.type === 'tabs' && col.tabs.includes(target) && action === 'tab-merge') {
      return { type: 'tabs', active: dragged, tabs: before ? [dragged, ...col.tabs] : [...col.tabs, dragged] };
    }
    if (col.type === 'split' && (col.top === target || col.bottom === target) && action === 'tab-merge') {
      return { type: 'tabs', active: dragged, tabs: before ? [dragged, col.top, col.bottom] : [col.top, col.bottom, dragged] };
    }
    return col;
  });
}

/**
 * True when dropping would only re-create the current arrangement, so the zone is not offered.
 */
export function isNoOpDrop(cols: PanelColumn[], dragged: PanelId, target: PanelId, action: BentoDropAction): boolean {
  if (action === 'column-before' || action === 'column-after') {
    const at = cols.findIndex((col) => col.type === 'single' && col.panel === dragged);
    const neighbour = cols[action === 'column-before' ? at + 1 : at - 1];
    return at >= 0 && neighbour !== undefined && panelsOf(neighbour).includes(target);
  }
  return cols.some((col) =>
    col.type === 'split'
      ? (action === 'split-top' && col.top === dragged && col.bottom === target) ||
        (action === 'split-bottom' && col.top === target && col.bottom === dragged)
      : col.type === 'tabs' && action === 'tab-merge' && col.tabs.includes(dragged) && col.tabs.includes(target),
  );
}

/**
 * Updates active tab for a tabbed column at columnIndex.
 */
export function setActiveTab(cols: PanelColumn[], columnIndex: number, tab: PanelId): PanelColumn[] {
  const col = cols[columnIndex];
  if (!col || col.type !== 'tabs' || !col.tabs.includes(tab)) return cols;
  return cols.map((c, i) => (i === columnIndex ? { ...col, active: tab } : c));
}

/**
 * Updates vertical split ratio for a split column at columnIndex.
 */
export function setSplitRatio(cols: PanelColumn[], columnIndex: number, ratio: number): PanelColumn[] {
  const col = cols[columnIndex];
  if (!col || col.type !== 'split') return cols;
  return cols.map((c, i) => (i === columnIndex ? { ...col, ratio: clampSplitRatio(ratio) } : c));
}

/**
 * Separates a panel out of a tab group into its own column on its tab's screen side: the first tab left, the rest right.
 */
export function unmergePanel(cols: PanelColumn[], panel: PanelId, mirrored: boolean): PanelColumn[] {
  const col = cols.find((c) => c.type === 'tabs' && c.tabs.includes(panel));
  if (col?.type !== 'tabs') return cols;
  const left = col.tabs[0] === panel;
  return applyDropAction(cols, panel, col.tabs.find((t) => t !== panel)!, left !== mirrored ? 'column-before' : 'column-after');
}

/** The open panel `panel` would join as a tab: none while it already sits in a tab group or shows alone. */
export function mergeTarget(shown: VisibleColumn[], panel: PanelId): PanelId | undefined {
  if (shown.some((col) => col.type === 'tabs' && col.tabs.includes(panel))) return undefined;
  return shown.flatMap(panelsOf).find((p) => p !== panel);
}

/** Every panel in screen order, left to right. */
export function panelScreenOrder(cols: PanelColumn[], mirrored: boolean): PanelId[] {
  return (mirrored ? [...cols].reverse() : cols).flatMap(panelsOf);
}
