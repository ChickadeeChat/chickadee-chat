import type { PanelId } from './sidePanels';

export type BentoDropAction = 'split-top' | 'split-bottom' | 'dock-left' | 'dock-right' | 'tab-merge';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DropTargetResult {
  action: BentoDropAction;
  ghostRect: Rect;
}

export type BentoSlot =
  | { type: 'single'; panel: PanelId }
  | { type: 'split'; direction: 'vertical'; ratio: number; top: PanelId; bottom: PanelId }
  | { type: 'tabs'; active: PanelId; tabs: PanelId[] };

export interface BentoLayoutState {
  left: BentoSlot | null;
  right: BentoSlot | null;
}

export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;
export const DEFAULT_SPLIT_RATIO = 0.5;

export function clampSplitRatio(ratio: number): number {
  if (Number.isNaN(ratio)) return DEFAULT_SPLIT_RATIO;
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
}

/**
 * Resolves drop zone based on mouse pointer and target bounding rectangle.
 * Split into quadrant edge bounds (25% top/bottom/left/right) and center 50% for tab merge.
 */
export function resolveDropTarget(
  pointer: { x: number; y: number },
  targetRect: Rect,
): DropTargetResult | null {
  if (targetRect.width <= 0 || targetRect.height <= 0) return null;

  const relX = (pointer.x - targetRect.left) / targetRect.width;
  const relY = (pointer.y - targetRect.top) / targetRect.height;

  // Allow a small grace margin outside the target box (10% padding)
  if (relX < -0.1 || relX > 1.1 || relY < -0.1 || relY > 1.1) return null;

  const clampedX = Math.max(0, Math.min(1, relX));
  const clampedY = Math.max(0, Math.min(1, relY));

  // Top edge (25%)
  if (clampedY < 0.25) {
    return {
      action: 'split-top',
      ghostRect: {
        left: targetRect.left,
        top: targetRect.top,
        width: targetRect.width,
        height: Math.round(targetRect.height * 0.5),
      },
    };
  }

  // Bottom edge (25%)
  if (clampedY > 0.75) {
    const halfH = Math.round(targetRect.height * 0.5);
    return {
      action: 'split-bottom',
      ghostRect: {
        left: targetRect.left,
        top: targetRect.top + targetRect.height - halfH,
        width: targetRect.width,
        height: halfH,
      },
    };
  }

  // Left edge (25%)
  if (clampedX < 0.25) {
    return {
      action: 'dock-left',
      ghostRect: {
        left: targetRect.left,
        top: targetRect.top,
        width: Math.round(targetRect.width * 0.5),
        height: targetRect.height,
      },
    };
  }

  // Right edge (25%)
  if (clampedX > 0.75) {
    const halfW = Math.round(targetRect.width * 0.5);
    return {
      action: 'dock-right',
      ghostRect: {
        left: targetRect.left + targetRect.width - halfW,
        top: targetRect.top,
        width: halfW,
        height: targetRect.height,
      },
    };
  }

  // Center (middle 50% box): combine into tabs
  return {
    action: 'tab-merge',
    ghostRect: {
      left: targetRect.left,
      top: targetRect.top,
      width: targetRect.width,
      height: targetRect.height,
    },
  };
}

/**
 * Removes a panel from a Bento slot, collapsing splits or tabs if only one remains.
 */
export function removePanelFromSlot(slot: BentoSlot | null, panel: PanelId): BentoSlot | null {
  if (!slot) return null;

  if (slot.type === 'single') {
    return slot.panel === panel ? null : slot;
  }

  if (slot.type === 'split') {
    if (slot.top === panel) return { type: 'single', panel: slot.bottom };
    if (slot.bottom === panel) return { type: 'single', panel: slot.top };
    return slot;
  }

  if (slot.type === 'tabs') {
    const remaining = slot.tabs.filter((t) => t !== panel);
    if (remaining.length === 0) return null;
    if (remaining.length === 1) return { type: 'single', panel: remaining[0] };
    const nextActive = slot.active === panel ? remaining[0] : slot.active;
    return { type: 'tabs', active: nextActive, tabs: remaining };
  }

  return slot;
}

/**
 * Removes a panel from the entire layout.
 */
export function removePanelFromLayout(layout: BentoLayoutState, panel: PanelId): BentoLayoutState {
  return {
    left: removePanelFromSlot(layout.left, panel),
    right: removePanelFromSlot(layout.right, panel),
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

  // Clean dragged panel from existing positions
  const clean = removePanelFromLayout(layout, dragged);

  // Helper to mutate matching slot
  const transformSlot = (slot: BentoSlot | null): BentoSlot | null => {
    if (!slot) return null;

    if (slot.type === 'single' && slot.panel === target) {
      if (action === 'split-top') {
        return { type: 'split', direction: 'vertical', ratio: DEFAULT_SPLIT_RATIO, top: dragged, bottom: target };
      }
      if (action === 'split-bottom') {
        return { type: 'split', direction: 'vertical', ratio: DEFAULT_SPLIT_RATIO, top: target, bottom: dragged };
      }
      if (action === 'tab-merge') {
        return { type: 'tabs', active: dragged, tabs: [target, dragged] };
      }
    }

    if (slot.type === 'tabs' && slot.tabs.includes(target)) {
      if (action === 'tab-merge') {
        const nextTabs = Array.from(new Set([...slot.tabs, dragged]));
        return { type: 'tabs', active: dragged, tabs: nextTabs };
      }
      if (action === 'split-top' || action === 'split-bottom') {
        return action === 'split-top'
          ? { type: 'split', direction: 'vertical', ratio: DEFAULT_SPLIT_RATIO, top: dragged, bottom: target }
          : { type: 'split', direction: 'vertical', ratio: DEFAULT_SPLIT_RATIO, top: target, bottom: dragged };
      }
    }

    if (slot.type === 'split' && (slot.top === target || slot.bottom === target)) {
      if (action === 'tab-merge') {
        const isTop = slot.top === target;
        return {
          type: 'split',
          direction: 'vertical',
          ratio: slot.ratio,
          top: isTop ? dragged : slot.top,
          bottom: isTop ? slot.bottom : dragged,
        };
      }
    }

    return slot;
  };

  // If action is cross-dock (dock-left or dock-right)
  if (action === 'dock-left') {
    return {
      left: clean.left ? transformSlot(clean.left) ?? { type: 'single', panel: dragged } : { type: 'single', panel: dragged },
      right: clean.right,
    };
  }

  if (action === 'dock-right') {
    return {
      left: clean.left,
      right: clean.right ? transformSlot(clean.right) ?? { type: 'single', panel: dragged } : { type: 'single', panel: dragged },
    };
  }

  return {
    left: transformSlot(clean.left),
    right: transformSlot(clean.right),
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
    // Stage fits vertically at full 16:9. Remainder is absorbed by panels or margins.
    const stageWidth = Math.max(minRoom, idealWidthForHeight);
    const stageHeight = Math.round(stageWidth * (9 / 16));
    const absorbingMargin = Math.max(0, availableWidth - stageWidth);
    return { stageWidth, stageHeight, absorbingMargin };
  }

  // Width-constrained: clamp to available width
  const stageWidth = availableWidth;
  const stageHeight = Math.min(availableHeight, Math.round(stageWidth * (9 / 16)));
  return { stageWidth, stageHeight, absorbingMargin: 0 };
}
