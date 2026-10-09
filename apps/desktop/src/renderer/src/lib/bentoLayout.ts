import type { PanelId } from './sidePanels';

export type BentoDropAction = 'split-top' | 'split-bottom' | 'tab-merge' | 'dock-side';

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

export type BentoColumn =
  | { type: 'single'; panel: PanelId }
  | { type: 'split'; ratio: number; top: PanelId; bottom: PanelId }
  | { type: 'tabs'; active: PanelId; tabs: PanelId[] };

export interface BentoLayoutState {
  left: BentoColumn[];
  right: BentoColumn[];
}

export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;
export const DEFAULT_SPLIT_RATIO = 0.5;

export function clampSplitRatio(ratio: number): number {
  if (Number.isNaN(ratio)) return DEFAULT_SPLIT_RATIO;
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
}

/**
 * Resolves drop zone based on mouse pointer and target bounding rectangle:
 * top 30% split-top, centre 40% tab-merge, bottom 30% split-bottom. A `blocked`
 * action (a no-op here) gives its area away, so the other two take half each.
 * The ghost is drawn in `columnRect`, the whole column the result will fill.
 */
export function resolveDropTarget(
  pointer: { x: number; y: number },
  targetRect: Rect,
  targetPanel: PanelId,
  blocked?: BentoDropAction,
  columnRect: Rect = targetRect,
): DropTargetResult | null {
  if (targetRect.width <= 0 || targetRect.height <= 0) return null;

  const relX = (pointer.x - targetRect.left) / targetRect.width;
  const relY = (pointer.y - targetRect.top) / targetRect.height;

  // Pointer must be inside or near the target box (within 5% margin)
  if (relX < -0.05 || relX > 1.05 || relY < -0.05 || relY > 1.05) return null;

  const zones = (['split-top', 'tab-merge', 'split-bottom'] as const).filter((a) => a !== blocked);
  const bounds = zones.length === 3 ? [0.3, 0.7] : [0.5];
  const action = zones[bounds.filter((b) => relY >= b).length];

  const halfH = Math.round(columnRect.height * 0.5);
  const ghostRect: Rect =
    action === 'split-top'
      ? { ...columnRect, height: halfH }
      : action === 'split-bottom'
        ? { ...columnRect, top: columnRect.top + columnRect.height - halfH, height: halfH }
        : { ...columnRect };
  return { action, targetPanel, ghostRect };
}

/**
 * Builds the default Bento layout from open panel IDs (side-by-side columns).
 */
export function buildDefaultBentoLayout(leftIds: PanelId[], rightIds: PanelId[]): BentoLayoutState {
  return {
    left: leftIds.map((id) => ({ type: 'single', panel: id })),
    right: rightIds.map((id) => ({ type: 'single', panel: id })),
  };
}

/**
 * Removes a panel from a list of columns, collapsing any split or tab group that held it.
 */
export function removePanelFromColumns(columns: BentoColumn[], panel: PanelId): BentoColumn[] {
  const next: BentoColumn[] = [];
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
    } else if (col.type === 'tabs') {
      const remaining = col.tabs.filter((t) => t !== panel);
      if (remaining.length === 1) {
        next.push({ type: 'single', panel: remaining[0] });
      } else if (remaining.length > 1) {
        const nextActive = col.active === panel ? remaining[0] : col.active;
        next.push({ type: 'tabs', active: nextActive, tabs: remaining });
      }
    }
  }
  return next;
}

/**
 * Removes a panel from the entire layout.
 */
export function removePanelFromLayout(layout: BentoLayoutState, panel: PanelId): BentoLayoutState {
  return {
    left: removePanelFromColumns(layout.left, panel),
    right: removePanelFromColumns(layout.right, panel),
  };
}

/**
 * Applies a drop action when moving draggedPanel relative to targetPanel.
 */
export function applyDropAction(
  layout: BentoLayoutState,
  dragged: PanelId,
  target: PanelId,
  action: BentoDropAction,
): BentoLayoutState {
  if (dragged === target) return layout;

  // Clean dragged panel from its prior location
  const clean = removePanelFromLayout(layout, dragged);

  const applyToSide = (cols: BentoColumn[]): BentoColumn[] => {
    return cols.map((col) => {
      if (col.type === 'single' && col.panel === target) {
        if (action === 'split-top') {
          return { type: 'split', ratio: DEFAULT_SPLIT_RATIO, top: dragged, bottom: target };
        }
        if (action === 'split-bottom') {
          return { type: 'split', ratio: DEFAULT_SPLIT_RATIO, top: target, bottom: dragged };
        }
        if (action === 'tab-merge') {
          return { type: 'tabs', active: dragged, tabs: [target, dragged] };
        }
      }
      if (col.type === 'tabs' && col.tabs.includes(target)) {
        if (action === 'tab-merge') {
          const nextTabs = Array.from(new Set([...col.tabs, dragged]));
          return { type: 'tabs', active: dragged, tabs: nextTabs };
        }
      }
      if (col.type === 'split' && (col.top === target || col.bottom === target)) {
        if (action === 'tab-merge') {
          return { type: 'tabs', active: dragged, tabs: [col.top, col.bottom] };
        }
      }
      return col;
    });
  };

  const hasTargetInLeft = clean.left.some((c) =>
    c.type === 'single' ? c.panel === target : c.type === 'split' ? c.top === target || c.bottom === target : c.tabs.includes(target),
  );

  if (hasTargetInLeft) {
    return {
      left: applyToSide(clean.left),
      right: clean.right,
    };
  }

  return {
    left: clean.left,
    right: applyToSide(clean.right),
  };
}

/**
 * True when dropping would only re-create the current arrangement, so the zone is not offered.
 */
export function isNoOpDrop(
  layout: BentoLayoutState,
  dragged: PanelId,
  target: PanelId,
  action: BentoDropAction,
): boolean {
  return [...layout.left, ...layout.right].some((col) =>
    col.type === 'split'
      ? (action === 'split-top' && col.top === dragged && col.bottom === target) ||
        (action === 'split-bottom' && col.top === target && col.bottom === dragged)
      : col.type === 'tabs' && action === 'tab-merge' && col.tabs.includes(dragged) && col.tabs.includes(target),
  );
}

/**
 * Extracts all panels present across columns.
 */
export function getPanelsInColumns(cols: BentoColumn[]): PanelId[] {
  const result: PanelId[] = [];
  for (const col of cols) {
    if (col.type === 'single') {
      result.push(col.panel);
    } else if (col.type === 'split') {
      result.push(col.top, col.bottom);
    } else if (col.type === 'tabs') {
      result.push(...col.tabs);
    }
  }
  return result;
}

/**
 * Reconciles bento layout against current open panels on each side:
 * - Drops closed panels from splits/tabs/columns.
 * - Adds newly opened panels as side-by-side single columns.
 * - Preserves existing splits and tab groups for open panels.
 */
export function reconcileBentoLayout(
  current: BentoLayoutState,
  openLeft: PanelId[],
  openRight: PanelId[],
): BentoLayoutState {
  let left = current.left;
  let right = current.right;

  const allOpen = new Set([...openLeft, ...openRight]);

  for (const p of getPanelsInColumns(left)) {
    if (!allOpen.has(p)) {
      left = removePanelFromColumns(left, p);
    }
  }

  for (const p of getPanelsInColumns(right)) {
    if (!allOpen.has(p)) {
      right = removePanelFromColumns(right, p);
    }
  }

  const present = new Set([...getPanelsInColumns(left), ...getPanelsInColumns(right)]);
  for (const p of openLeft) {
    if (!present.has(p)) {
      left = [...left, { type: 'single', panel: p }];
      present.add(p);
    }
  }
  for (const p of openRight) {
    if (!present.has(p)) {
      right = [...right, { type: 'single', panel: p }];
      present.add(p);
    }
  }

  return { left, right };
}

/**
 * Updates active tab for a tabbed column at columnIndex.
 */
export function setActiveTab(
  layout: BentoLayoutState,
  side: 'left' | 'right',
  columnIndex: number,
  tab: PanelId,
): BentoLayoutState {
  const cols = layout[side];
  const target = cols[columnIndex];
  if (!target || target.type !== 'tabs') return layout;
  const nextCols = cols.map((c, i) => (i === columnIndex ? { ...target, active: tab } : c));
  return { ...layout, [side]: nextCols };
}

/**
 * Updates vertical split ratio for a split column at columnIndex.
 */
export function setSplitRatio(
  layout: BentoLayoutState,
  side: 'left' | 'right',
  columnIndex: number,
  ratio: number,
): BentoLayoutState {
  const cols = layout[side];
  const target = cols[columnIndex];
  if (!target || target.type !== 'split') return layout;
  const nextCols = cols.map((c, i) => (i === columnIndex ? { ...target, ratio: clampSplitRatio(ratio) } : c));
  return { ...layout, [side]: nextCols };
}

/**
 * Separates a panel out of a stack/tab into its own standalone column.
 */
export function unmergePanel(layout: BentoLayoutState, panel: PanelId): BentoLayoutState {
  const inLeft = layout.left.some((col) =>
    col.type === 'single'
      ? col.panel === panel
      : col.type === 'split'
        ? col.top === panel || col.bottom === panel
        : col.tabs.includes(panel),
  );
  const clean = removePanelFromLayout(layout, panel);
  if (inLeft) {
    return {
      left: [...clean.left, { type: 'single', panel }],
      right: clean.right,
    };
  }
  return {
    left: clean.left,
    right: [...clean.right, { type: 'single', panel }],
  };
}

/**
 * Calculates stage dimensions with 16:9 aspect priority, giving adjacent Bento tiles
 * priority absorption of remainder space.
 */
export function calculate16to9StageReflow(input: {
  viewportWidth: number;
  viewportHeight: number;
  dockedPanelsWidth: number;
  minRoomWidth?: number;
}): { stageWidth: number; stageHeight: number; absorbingMargin: number } {
  const minRoom = input.minRoomWidth ?? 240;
  const availableWidth = Math.max(minRoom, input.viewportWidth - input.dockedPanelsWidth);
  const availableHeight = Math.max(180, input.viewportHeight);

  // Target 16:9
  const idealWidthForHeight = Math.round(availableHeight * (16 / 9));

  if (idealWidthForHeight <= availableWidth) {
    const stageWidth = Math.max(minRoom, idealWidthForHeight);
    const stageHeight = Math.round(stageWidth * (9 / 16));
    const absorbingMargin = Math.max(0, availableWidth - stageWidth);
    return { stageWidth, stageHeight, absorbingMargin };
  }

  const stageWidth = availableWidth;
  const stageHeight = Math.min(availableHeight, Math.round(stageWidth * (9 / 16)));
  return { stageWidth, stageHeight, absorbingMargin: 0 };
}

