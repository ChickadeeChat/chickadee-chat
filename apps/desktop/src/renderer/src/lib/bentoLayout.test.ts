import { describe, expect, it } from 'vitest';
import {
  applyDropAction,
  buildDefaultBentoLayout,
  calculate16to9StageReflow,
  clampSplitRatio,
  isNoOpDrop,
  reconcileBentoLayout,
  removePanelFromColumns,
  removePanelFromLayout,
  resolveDropTarget,
  setActiveTab,
  setSplitRatio,
  unmergePanel,
  type BentoColumn,
  type BentoLayoutState,
  type Rect,
} from './bentoLayout';

describe('clampSplitRatio', () => {
  it('clamps values below minimum and above maximum', () => {
    expect(clampSplitRatio(0.1)).toBe(0.2);
    expect(clampSplitRatio(0.9)).toBe(0.8);
    expect(clampSplitRatio(0.5)).toBe(0.5);
    expect(clampSplitRatio(Number.NaN)).toBe(0.5);
  });
});

describe('resolveDropTarget', () => {
  const targetRect: Rect = { left: 100, top: 100, width: 400, height: 600 };

  it('detects top 30% as split-top', () => {
    const res = resolveDropTarget({ x: 300, y: 150 }, targetRect, 'chat');
    expect(res).not.toBeNull();
    expect(res?.action).toBe('split-top');
    expect(res?.targetPanel).toBe('chat');
    expect(res?.ghostRect).toEqual({ left: 100, top: 100, width: 400, height: 300 });
  });

  it('detects bottom 30% as split-bottom', () => {
    const res = resolveDropTarget({ x: 300, y: 650 }, targetRect, 'chat');
    expect(res).not.toBeNull();
    expect(res?.action).toBe('split-bottom');
    expect(res?.targetPanel).toBe('chat');
    expect(res?.ghostRect).toEqual({ left: 100, top: 400, width: 400, height: 300 });
  });

  it('detects center as tab-merge', () => {
    const res = resolveDropTarget({ x: 300, y: 400 }, targetRect, 'chat');
    expect(res).not.toBeNull();
    expect(res?.action).toBe('tab-merge');
    expect(res?.targetPanel).toBe('chat');
    expect(res?.ghostRect).toEqual(targetRect);
  });

  it('gives a blocked zone to the other two, half each', () => {
    // y 250 is the old split-top zone; y 450 the old tab-merge zone.
    expect(resolveDropTarget({ x: 300, y: 250 }, targetRect, 'chat', 'split-top')?.action).toBe('tab-merge');
    expect(resolveDropTarget({ x: 300, y: 450 }, targetRect, 'chat', 'split-top')?.action).toBe('split-bottom');
    expect(resolveDropTarget({ x: 300, y: 450 }, targetRect, 'chat', 'split-bottom')?.action).toBe('tab-merge');
    expect(resolveDropTarget({ x: 300, y: 350 }, targetRect, 'chat', 'tab-merge')?.action).toBe('split-top');
    expect(resolveDropTarget({ x: 300, y: 450 }, targetRect, 'chat', 'tab-merge')?.action).toBe('split-bottom');
  });

  it('picks the zone in the target but draws the ghost in its column', () => {
    const column: Rect = { left: 100, top: 0, width: 400, height: 1200 };
    expect(resolveDropTarget({ x: 300, y: 400 }, targetRect, 'chat', undefined, column)?.ghostRect).toEqual(column);
    expect(resolveDropTarget({ x: 300, y: 650 }, targetRect, 'chat', undefined, column)?.ghostRect).toEqual({
      left: 100,
      top: 600,
      width: 400,
      height: 600,
    });
  });

  it('returns null when pointer is outside rect bounds', () => {
    const res = resolveDropTarget({ x: 900, y: 900 }, targetRect, 'chat');
    expect(res).toBeNull();
  });
});

describe('buildDefaultBentoLayout', () => {
  it('creates independent single columns for all open panel IDs', () => {
    const layout = buildDefaultBentoLayout([], ['chat', 'soundboard']);
    expect(layout.left).toEqual([]);
    expect(layout.right).toEqual([
      { type: 'single', panel: 'chat' },
      { type: 'single', panel: 'soundboard' },
    ]);
  });
});

describe('removePanelFromColumns and removePanelFromLayout', () => {
  it('removes panel from single column', () => {
    const cols: BentoColumn[] = [{ type: 'single', panel: 'chat' }];
    expect(removePanelFromColumns(cols, 'chat')).toEqual([]);
    expect(removePanelFromColumns(cols, 'soundboard')).toEqual(cols);
  });

  it('collapses split column to single when one is removed', () => {
    const cols: BentoColumn[] = [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }];
    expect(removePanelFromColumns(cols, 'chat')).toEqual([{ type: 'single', panel: 'soundboard' }]);
    expect(removePanelFromColumns(cols, 'soundboard')).toEqual([{ type: 'single', panel: 'chat' }]);
  });

  it('collapses 2-item tabs into single column when one is removed', () => {
    const cols: BentoColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];
    expect(removePanelFromColumns(cols, 'chat')).toEqual([{ type: 'single', panel: 'soundboard' }]);
  });

  it('removes panel from layout', () => {
    const layout: BentoLayoutState = {
      left: [{ type: 'single', panel: 'chat' }],
      right: [{ type: 'single', panel: 'soundboard' }],
    };
    const next = removePanelFromLayout(layout, 'chat');
    expect(next.left).toEqual([]);
    expect(next.right).toEqual([{ type: 'single', panel: 'soundboard' }]);
  });
});

describe('applyDropAction', () => {
  const initial: BentoLayoutState = {
    left: [],
    right: [
      { type: 'single', panel: 'chat' },
      { type: 'single', panel: 'soundboard' },
    ],
  };

  it('does nothing when dragged is same as target', () => {
    expect(applyDropAction(initial, 'chat', 'chat', 'tab-merge')).toBe(initial);
  });

  it('merges two columns into tabs on tab-merge', () => {
    const res = applyDropAction(initial, 'soundboard', 'chat', 'tab-merge');
    expect(res.right).toEqual([
      {
        type: 'tabs',
        active: 'soundboard',
        tabs: ['chat', 'soundboard'],
      },
    ]);
  });

  it('merges two columns into vertical split on split-top', () => {
    const res = applyDropAction(initial, 'soundboard', 'chat', 'split-top');
    expect(res.right).toEqual([
      {
        type: 'split',
        ratio: 0.5,
        top: 'soundboard',
        bottom: 'chat',
      },
    ]);
  });

  it('merges two columns into vertical split on split-bottom', () => {
    const res = applyDropAction(initial, 'soundboard', 'chat', 'split-bottom');
    expect(res.right).toEqual([
      {
        type: 'split',
        ratio: 0.5,
        top: 'chat',
        bottom: 'soundboard',
      },
    ]);
  });
});

describe('unmergePanel', () => {
  it('unmerges a panel from a split column into its own column', () => {
    const merged: BentoLayoutState = {
      left: [],
      right: [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }],
    };
    const unmerged = unmergePanel(merged, 'soundboard');
    expect(unmerged.right).toEqual([
      { type: 'single', panel: 'chat' },
      { type: 'single', panel: 'soundboard' },
    ]);
  });
});

describe('calculate16to9StageReflow', () => {
  it('locks 16:9 aspect ratio and yields absorbing margin when width is available', () => {
    const result = calculate16to9StageReflow({
      viewportWidth: 1600,
      viewportHeight: 720,
      dockedPanelsWidth: 320,
    });
    expect(result.stageWidth).toBe(1280);
    expect(result.stageHeight).toBe(720);
    expect(result.absorbingMargin).toBe(0);
  });

  it('absorbs leftover margin when viewport is wider than 16:9 stage', () => {
    const result = calculate16to9StageReflow({
      viewportWidth: 1920,
      viewportHeight: 720,
      dockedPanelsWidth: 320,
    });
    expect(result.stageWidth).toBe(1280);
    expect(result.absorbingMargin).toBe(320);
  });

  it('clamps to available width when viewport is narrow', () => {
    const result = calculate16to9StageReflow({
      viewportWidth: 800,
      viewportHeight: 720,
      dockedPanelsWidth: 300,
    });
    expect(result.stageWidth).toBe(500);
    expect(result.stageHeight).toBe(Math.round(500 * (9 / 16)));
    expect(result.absorbingMargin).toBe(0);
  });
});

describe('reconcileBentoLayout', () => {
  it('adds newly opened panels as side-by-side single columns', () => {
    const current: BentoLayoutState = { left: [], right: [{ type: 'single', panel: 'chat' }] };
    const next = reconcileBentoLayout(current, [], ['chat', 'soundboard']);
    expect(next.right).toEqual([
      { type: 'single', panel: 'chat' },
      { type: 'single', panel: 'soundboard' },
    ]);
  });

  it('removes closed panels and collapses remaining split or tabs', () => {
    const current: BentoLayoutState = {
      left: [],
      right: [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }],
    };
    const next = reconcileBentoLayout(current, [], ['soundboard']);
    expect(next.right).toEqual([{ type: 'single', panel: 'soundboard' }]);
  });
});

describe('setActiveTab and setSplitRatio', () => {
  it('switches active tab in tabs column', () => {
    const current: BentoLayoutState = {
      left: [],
      right: [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }],
    };
    const next = setActiveTab(current, 'right', 0, 'soundboard');
    expect(next.right[0]).toEqual({ type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] });
  });

  it('updates split ratio with clamping in split column', () => {
    const current: BentoLayoutState = {
      left: [],
      right: [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }],
    };
    const next = setSplitRatio(current, 'right', 0, 0.7);
    expect(next.right[0]).toEqual({ type: 'split', ratio: 0.7, top: 'chat', bottom: 'soundboard' });
  });
});


describe('isNoOpDrop', () => {
  const split: BentoLayoutState = {
    left: [],
    right: [{ type: 'split', ratio: 0.3, top: 'chat', bottom: 'soundboard' }],
  };
  const tabs: BentoLayoutState = {
    left: [],
    right: [{ type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] }],
  };
  const singles = buildDefaultBentoLayout([], ['chat', 'soundboard']);

  it('flags re-stacking a panel where it already sits', () => {
    expect(isNoOpDrop(split, 'chat', 'soundboard', 'split-top')).toBe(true);
    expect(isNoOpDrop(split, 'soundboard', 'chat', 'split-bottom')).toBe(true);
  });

  it('allows swapping or tabbing a split', () => {
    expect(isNoOpDrop(split, 'chat', 'soundboard', 'split-bottom')).toBe(false);
    expect(isNoOpDrop(split, 'chat', 'soundboard', 'tab-merge')).toBe(false);
  });

  it('flags merging a tab into its own group, but allows splitting it out', () => {
    expect(isNoOpDrop(tabs, 'chat', 'soundboard', 'tab-merge')).toBe(true);
    expect(isNoOpDrop(tabs, 'chat', 'soundboard', 'split-top')).toBe(false);
  });

  it('allows every action between separate columns', () => {
    expect(isNoOpDrop(singles, 'chat', 'soundboard', 'split-top')).toBe(false);
    expect(isNoOpDrop(singles, 'chat', 'soundboard', 'tab-merge')).toBe(false);
  });
});
