import { describe, expect, it } from 'vitest';
import { DEFAULT_PANEL_LAYOUT, type PanelColumn } from '@chickadee/shared';
import {
  applyDropAction,
  hitTestDrop,
  isNoOpDrop,
  mergeTarget,
  panelScreenOrder,
  panelState,
  removePanelFromColumns,
  resolveDropTarget,
  setActiveTab,
  setSplitRatio,
  unmergePanel,
  visibleColumns,
  type DropPane,
  type DropTab,
  type Rect,
} from './bentoLayout';

/** Two single columns, chat nearest the stage. */
const SIDE_BY_SIDE: PanelColumn[] = [
  { type: 'single', panel: 'chat' },
  { type: 'single', panel: 'soundboard' },
];

const BOTH = { chat: true, soundboard: true };

describe('resolveDropTarget', () => {
  const targetRect: Rect = { left: 100, top: 100, width: 400, height: 600 };

  it('detects top 30% as split-top', () => {
    const res = resolveDropTarget({ x: 300, y: 150 }, targetRect, 'chat');
    expect(res).not.toBeNull();
    expect(res?.action).toBe('split-top');
    expect(res?.targetPanel).toBe('chat');
    expect(res?.ghostRect).toEqual({ left: 100, top: 100, width: 400, height: 296 });
  });

  it('detects bottom 30% as split-bottom', () => {
    const res = resolveDropTarget({ x: 300, y: 650 }, targetRect, 'chat');
    expect(res).not.toBeNull();
    expect(res?.action).toBe('split-bottom');
    expect(res?.targetPanel).toBe('chat');
    expect(res?.ghostRect).toEqual({ left: 100, top: 404, width: 400, height: 296 });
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
    expect(resolveDropTarget({ x: 300, y: 250 }, targetRect, 'chat', ['split-top'])?.action).toBe('tab-merge');
    expect(resolveDropTarget({ x: 300, y: 450 }, targetRect, 'chat', ['split-top'])?.action).toBe('split-bottom');
    expect(resolveDropTarget({ x: 300, y: 450 }, targetRect, 'chat', ['split-bottom'])?.action).toBe('tab-merge');
    expect(resolveDropTarget({ x: 300, y: 350 }, targetRect, 'chat', ['tab-merge'])?.action).toBe('split-top');
    expect(resolveDropTarget({ x: 300, y: 450 }, targetRect, 'chat', ['tab-merge'])?.action).toBe('split-bottom');
  });

  it('picks the zone in the target but draws the ghost in its column', () => {
    const column: Rect = { left: 100, top: 0, width: 400, height: 1200 };
    expect(resolveDropTarget({ x: 300, y: 400 }, targetRect, 'chat', [], column)?.ghostRect).toEqual(column);
    expect(resolveDropTarget({ x: 300, y: 650 }, targetRect, 'chat', [], column)?.ghostRect).toEqual({
      left: 100,
      top: 604,
      width: 400,
      height: 596,
    });
  });

  it('maps the outer quarters to side by side, ghosting that half of the column', () => {
    expect(resolveDropTarget({ x: 150, y: 400 }, targetRect, 'chat')).toEqual({
      action: 'column-before',
      targetPanel: 'chat',
      ghostRect: { left: 100, top: 100, width: 196, height: 600 },
    });
    expect(resolveDropTarget({ x: 450, y: 400 }, targetRect, 'chat')?.ghostRect).toEqual({
      left: 304,
      top: 100,
      width: 196,
      height: 600,
    });
  });

  it('mirrored swaps which band is before, keeping the ghost on the hovered band', () => {
    const left = resolveDropTarget({ x: 150, y: 400 }, targetRect, 'chat', [], targetRect, true);
    expect(left?.action).toBe('column-after');
    expect(left?.ghostRect).toEqual({ left: 100, top: 100, width: 196, height: 600 });
    const right = resolveDropTarget({ x: 450, y: 400 }, targetRect, 'chat', [], targetRect, true);
    expect(right?.action).toBe('column-before');
    expect(right?.ghostRect.left).toBe(304);
  });

  it('gives a blocked side band to the vertical zones', () => {
    expect(resolveDropTarget({ x: 150, y: 150 }, targetRect, 'chat', ['column-before'])?.action).toBe('split-top');
    expect(resolveDropTarget({ x: 450, y: 400 }, targetRect, 'chat', ['column-before'])?.action).toBe('column-after');
  });

  it('returns null when pointer is outside rect bounds', () => {
    const res = resolveDropTarget({ x: 900, y: 900 }, targetRect, 'chat');
    expect(res).toBeNull();
  });
});

describe('visibleColumns', () => {
  const split: PanelColumn = { type: 'split', ratio: 0.3, top: 'chat', bottom: 'soundboard' };
  const tabs: PanelColumn = { type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] };

  it('shows open singles with their stored index and owner', () => {
    expect(visibleColumns(SIDE_BY_SIDE, { chat: false, soundboard: true })).toEqual([
      { type: 'single', panel: 'soundboard', index: 1, owner: 'soundboard' },
    ]);
  });

  it('opens both panels as one tab group by default, chat in front', () => {
    expect(visibleColumns(DEFAULT_PANEL_LAYOUT, { chat: true, soundboard: true })).toEqual([
      { type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'], index: 0, owner: 'chat' },
    ]);
  });

  it('drops fully closed columns', () => {
    expect(visibleColumns(SIDE_BY_SIDE, { chat: false, soundboard: false })).toEqual([]);
  });

  it('keeps a split whole when both halves are open, owned by the top', () => {
    expect(visibleColumns([split], BOTH)).toEqual([{ ...split, index: 0, owner: 'chat' }]);
  });

  it('turns a split with a closed half into the open half, and returns when it reopens', () => {
    const cols = [split];
    expect(visibleColumns(cols, { chat: false, soundboard: true })).toEqual([
      { type: 'single', panel: 'soundboard', index: 0, owner: 'soundboard' },
    ]);
    expect(cols).toEqual([split]);
    expect(visibleColumns(cols, BOTH)[0]).toMatchObject({ type: 'split', top: 'chat', bottom: 'soundboard' });
  });

  it('owns a tab column by its first open tab, not the active one', () => {
    expect(visibleColumns([tabs], BOTH)).toEqual([
      { type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'], index: 0, owner: 'chat' },
    ]);
  });

  it('collapses tabs to the open one, so a closed active tab never shows', () => {
    expect(visibleColumns([tabs], { chat: true, soundboard: false })).toEqual([
      { type: 'single', panel: 'chat', index: 0, owner: 'chat' },
    ]);
    expect(visibleColumns([tabs], BOTH)[0]).toMatchObject({ type: 'tabs', active: 'soundboard' });
  });

  it('indexes by stored position even when earlier columns are closed', () => {
    expect(visibleColumns([SIDE_BY_SIDE[0], tabs], { chat: false, soundboard: true })[0].index).toBe(1);
  });
});

describe('panelState', () => {
  const split: PanelColumn = { type: 'split', ratio: 0.3, top: 'chat', bottom: 'soundboard' };
  const tabs: PanelColumn = { type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] };

  it.each([
    ['a single', SIDE_BY_SIDE, BOTH, 'chat', 'shown'],
    ['a single, closed', SIDE_BY_SIDE, { chat: false, soundboard: true }, 'chat', 'closed'],
    ['a split top', [split], BOTH, 'chat', 'shown'],
    ['a split bottom', [split], BOTH, 'soundboard', 'shown'],
    ['the active tab', [tabs], BOTH, 'soundboard', 'shown'],
    ['a background tab', [tabs], BOTH, 'chat', 'behind'],
    ['a closed tab', [tabs], { chat: false, soundboard: true }, 'chat', 'closed'],
  ] as const)('%s', (_name, cols, open, panel, expected) => {
    expect(panelState(visibleColumns([...cols], open), panel)).toBe(expected);
  });
});

describe('removePanelFromColumns', () => {
  it('removes panel from single column', () => {
    const cols: PanelColumn[] = [{ type: 'single', panel: 'chat' }];
    expect(removePanelFromColumns(cols, 'chat')).toEqual([]);
    expect(removePanelFromColumns(cols, 'soundboard')).toEqual(cols);
  });

  it('collapses split column to single when one is removed', () => {
    const cols: PanelColumn[] = [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }];
    expect(removePanelFromColumns(cols, 'chat')).toEqual([{ type: 'single', panel: 'soundboard' }]);
    expect(removePanelFromColumns(cols, 'soundboard')).toEqual([{ type: 'single', panel: 'chat' }]);
  });

  it('collapses 2-item tabs into single column when one is removed', () => {
    const cols: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];
    expect(removePanelFromColumns(cols, 'chat')).toEqual([{ type: 'single', panel: 'soundboard' }]);
  });
});

describe('applyDropAction', () => {
  it('does nothing when dragged is same as target', () => {
    expect(applyDropAction(SIDE_BY_SIDE, 'chat', 'chat', 'tab-merge')).toBe(SIDE_BY_SIDE);
  });

  it('merges two columns into tabs on tab-merge', () => {
    expect(applyDropAction(SIDE_BY_SIDE, 'soundboard', 'chat', 'tab-merge')).toEqual([
      { type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] },
    ]);
  });

  it('merges two columns into vertical split on split-top', () => {
    expect(applyDropAction(SIDE_BY_SIDE, 'soundboard', 'chat', 'split-top')).toEqual([
      { type: 'split', ratio: 0.5, top: 'soundboard', bottom: 'chat' },
    ]);
  });

  it('merges two columns into vertical split on split-bottom', () => {
    expect(applyDropAction(SIDE_BY_SIDE, 'soundboard', 'chat', 'split-bottom')).toEqual([
      { type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' },
    ]);
  });

  it('keeps the target column where it was in the list', () => {
    const cols: PanelColumn[] = [
      { type: 'single', panel: 'soundboard' },
      { type: 'single', panel: 'chat' },
    ];
    expect(applyDropAction(cols, 'chat', 'soundboard', 'tab-merge')).toEqual([
      { type: 'tabs', active: 'chat', tabs: ['soundboard', 'chat'] },
    ]);
  });
});

describe('tab-merge side', () => {
  const tabsOf = (cols: PanelColumn[]): string[] => (cols[0].type === 'tabs' ? cols[0].tabs : []);
  const reversed: PanelColumn[] = [...SIDE_BY_SIDE].reverse();
  const split: PanelColumn[] = [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }];

  it('lands on the side the dragged panel came from', () => {
    expect(tabsOf(applyDropAction(SIDE_BY_SIDE, 'soundboard', 'chat', 'tab-merge'))).toEqual(['chat', 'soundboard']);
    expect(tabsOf(applyDropAction(SIDE_BY_SIDE, 'chat', 'soundboard', 'tab-merge'))).toEqual(['chat', 'soundboard']);
    expect(tabsOf(applyDropAction(reversed, 'chat', 'soundboard', 'tab-merge'))).toEqual(['soundboard', 'chat']);
    expect(tabsOf(applyDropAction(reversed, 'soundboard', 'chat', 'tab-merge'))).toEqual(['soundboard', 'chat']);
  });

  it('reads stored order reversed when the sidebar is on the right', () => {
    expect(tabsOf(applyDropAction(SIDE_BY_SIDE, 'soundboard', 'chat', 'tab-merge', true))).toEqual(['soundboard', 'chat']);
    expect(tabsOf(applyDropAction(SIDE_BY_SIDE, 'chat', 'soundboard', 'tab-merge', true))).toEqual(['soundboard', 'chat']);
    expect(tabsOf(applyDropAction(reversed, 'chat', 'soundboard', 'tab-merge', true))).toEqual(['chat', 'soundboard']);
  });

  it('puts a split panel first when it was the top, last when the bottom', () => {
    expect(tabsOf(applyDropAction(split, 'chat', 'soundboard', 'tab-merge'))).toEqual(['chat', 'soundboard']);
    expect(tabsOf(applyDropAction(split, 'soundboard', 'chat', 'tab-merge'))).toEqual(['chat', 'soundboard']);
  });
});

describe('tab-move', () => {
  it('swaps two tabs and activates the moved one', () => {
    const tabs: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];
    expect(applyDropAction(tabs, 'soundboard', 'chat', 'tab-move')).toEqual([
      { type: 'tabs', active: 'soundboard', tabs: ['soundboard', 'chat'] },
    ]);
    expect(applyDropAction(tabs, 'chat', 'soundboard', 'tab-move')).toEqual([
      { type: 'tabs', active: 'chat', tabs: ['soundboard', 'chat'] },
    ]);
  });
});

describe('side by side drops', () => {
  const split: PanelColumn[] = [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }];
  const tabs: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];

  it('unstacks a split into columns on the chosen side', () => {
    expect(applyDropAction(split, 'chat', 'soundboard', 'column-after')).toEqual([
      { type: 'single', panel: 'soundboard' },
      { type: 'single', panel: 'chat' },
    ]);
    expect(applyDropAction(split, 'chat', 'soundboard', 'column-before')).toEqual(SIDE_BY_SIDE);
  });

  it('unstacks a tab group', () => {
    expect(applyDropAction(tabs, 'soundboard', 'chat', 'column-after')).toEqual(SIDE_BY_SIDE);
  });

  it('reorders columns', () => {
    expect(applyDropAction(SIDE_BY_SIDE, 'chat', 'soundboard', 'column-after')).toEqual([
      { type: 'single', panel: 'soundboard' },
      { type: 'single', panel: 'chat' },
    ]);
  });

  it('flags a column already on that side as a no-op', () => {
    expect(isNoOpDrop(SIDE_BY_SIDE, 'chat', 'soundboard', 'column-before')).toBe(true);
    expect(isNoOpDrop(SIDE_BY_SIDE, 'soundboard', 'chat', 'column-after')).toBe(true);
    expect(isNoOpDrop(SIDE_BY_SIDE, 'chat', 'soundboard', 'column-after')).toBe(false);
    expect(isNoOpDrop(split, 'chat', 'soundboard', 'column-before')).toBe(false);
  });
});

describe('unmergePanel', () => {
  const tabs: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];
  const flipped: PanelColumn[] = [...SIDE_BY_SIDE].reverse();

  it('pops the first tab out to the screen left and the second to the right', () => {
    expect(unmergePanel(tabs, 'chat', false)).toEqual(SIDE_BY_SIDE);
    expect(unmergePanel(tabs, 'soundboard', false)).toEqual(SIDE_BY_SIDE);
  });

  it('reverses the stored side when mirrored', () => {
    expect(unmergePanel(tabs, 'chat', true)).toEqual(flipped);
    expect(unmergePanel(tabs, 'soundboard', true)).toEqual(flipped);
  });

  it('does not move a panel that is not in a tab group', () => {
    expect(unmergePanel(SIDE_BY_SIDE, 'chat', false)).toBe(SIDE_BY_SIDE);
  });
});

describe('mergeTarget', () => {
  const open = { chat: true, soundboard: true };

  it('offers the other open panel when they show apart', () => {
    expect(mergeTarget(visibleColumns(SIDE_BY_SIDE, open), 'chat')).toBe('soundboard');
    const split: PanelColumn[] = [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }];
    expect(mergeTarget(visibleColumns(split, open), 'soundboard')).toBe('chat');
  });

  it('offers nothing to a tab or a panel showing alone', () => {
    expect(mergeTarget(visibleColumns(DEFAULT_PANEL_LAYOUT, open), 'chat')).toBeUndefined();
    expect(mergeTarget(visibleColumns(SIDE_BY_SIDE, { chat: true, soundboard: false }), 'chat')).toBeUndefined();
  });
});

describe('panelScreenOrder', () => {
  const split: PanelColumn[] = [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }];
  const tabs: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['soundboard', 'chat'] }];

  it('runs stage-outward unmirrored and reversed mirrored', () => {
    expect(panelScreenOrder(SIDE_BY_SIDE, false)).toEqual(['chat', 'soundboard']);
    expect(panelScreenOrder(SIDE_BY_SIDE, true)).toEqual(['soundboard', 'chat']);
  });

  it('keeps a split top first and a group left to right either way', () => {
    expect(panelScreenOrder(split, true)).toEqual(['chat', 'soundboard']);
    expect(panelScreenOrder(tabs, false)).toEqual(['soundboard', 'chat']);
    expect(panelScreenOrder(tabs, true)).toEqual(['soundboard', 'chat']);
  });
});

describe('setActiveTab and setSplitRatio', () => {
  it('switches active tab in tabs column', () => {
    const cols: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];
    expect(setActiveTab(cols, 0, 'soundboard')[0]).toEqual({ type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] });
  });

  it('updates split ratio with clamping in split column', () => {
    const cols: PanelColumn[] = [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }];
    expect(setSplitRatio(cols, 0, 0.7)[0]).toEqual({ type: 'split', ratio: 0.7, top: 'chat', bottom: 'soundboard' });
    expect(setSplitRatio(cols, 0, 0.99)[0]).toMatchObject({ ratio: 0.8 });
  });

  it('ignores a column of the wrong type', () => {
    expect(setSplitRatio(SIDE_BY_SIDE, 0, 0.7)).toBe(SIDE_BY_SIDE);
    expect(setActiveTab(SIDE_BY_SIDE, 0, 'chat')).toBe(SIDE_BY_SIDE);
  });
});

describe('isNoOpDrop', () => {
  const split: PanelColumn[] = [{ type: 'split', ratio: 0.3, top: 'chat', bottom: 'soundboard' }];
  const tabs: PanelColumn[] = [{ type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] }];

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
    expect(isNoOpDrop(SIDE_BY_SIDE, 'chat', 'soundboard', 'split-top')).toBe(false);
    expect(isNoOpDrop(SIDE_BY_SIDE, 'chat', 'soundboard', 'tab-merge')).toBe(false);
  });
});

describe('hitTestDrop', () => {
  const column: Rect = { left: 100, top: 0, width: 400, height: 1000 };
  const chatRect: Rect = { left: 100, top: 0, width: 400, height: 500 };
  const soundRect: Rect = { left: 100, top: 500, width: 400, height: 500 };
  const panes: DropPane[] = [
    { panel: 'chat', rect: chatRect, columnRect: column },
    { panel: 'soundboard', rect: soundRect, columnRect: column },
  ];
  const split: PanelColumn[] = [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }];

  it('resolves against the hovered pane whichever panel is dragged, ghosting the column', () => {
    const overSound = hitTestDrop({ x: 300, y: 700 }, panes, split, visibleColumns(split, BOTH), 'chat', false);
    expect(overSound).toMatchObject({ action: 'tab-merge', targetPanel: 'soundboard', ghostRect: column });
    const overChat = hitTestDrop({ x: 300, y: 250 }, panes, split, visibleColumns(split, BOTH), 'soundboard', false);
    expect(overChat).toMatchObject({ action: 'tab-merge', targetPanel: 'chat', ghostRect: column });
  });

  it('skips the dragged pane', () => {
    expect(hitTestDrop({ x: 300, y: 250 }, panes, split, visibleColumns(split, BOTH), 'chat', false)).toBeNull();
  });

  it('splits the front tab out of its own group against the tab behind', () => {
    const tabs: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];
    const front: DropPane[] = [{ panel: 'chat', rect: column, columnRect: column }];
    expect(hitTestDrop({ x: 300, y: 100 }, front, tabs, visibleColumns(tabs, BOTH), 'chat', false)).toMatchObject({ action: 'split-top', targetPanel: 'soundboard' });
    expect(hitTestDrop({ x: 300, y: 900 }, front, tabs, visibleColumns(tabs, BOTH), 'chat', false)?.action).toBe('split-bottom');
    expect(hitTestDrop({ x: 450, y: 500 }, front, tabs, visibleColumns(tabs, BOTH), 'chat', false)?.action).toBe('column-after');
    // tab-merge is a no-op here, so the two splits take half each.
    expect(hitTestDrop({ x: 300, y: 450 }, front, tabs, visibleColumns(tabs, BOTH), 'chat', false)?.action).toBe('split-top');
  });

  it('offers nothing for the only open tab of a stored group', () => {
    const front: DropPane[] = [{ panel: 'chat', rect: column, columnRect: column }];
    const shown = visibleColumns(DEFAULT_PANEL_LAYOUT, { chat: true, soundboard: false });
    expect(hitTestDrop({ x: 300, y: 100 }, front, DEFAULT_PANEL_LAYOUT, shown, 'chat', false)).toBeNull();
  });

  it('lets the first resolving pane win', () => {
    // Inside both panes' 5% margins: y 510 is the chat pane's bottom edge and the soundboard's top.
    expect(hitTestDrop({ x: 300, y: 510 }, panes, SIDE_BY_SIDE, visibleColumns(SIDE_BY_SIDE, BOTH), 'chat', false)?.targetPanel).toBe('soundboard');
    const three: DropPane[] = [{ panel: 'chat', rect: chatRect, columnRect: column }, ...panes];
    expect(hitTestDrop({ x: 300, y: 495 }, three, SIDE_BY_SIDE, visibleColumns(SIDE_BY_SIDE, BOTH), 'soundboard', false)?.targetPanel).toBe('chat');
  });

  it('blocks actions that would re-create the layout', () => {
    // chat already sits directly above soundboard: split-top over it is a no-op, so its zone goes to tab-merge.
    const res = hitTestDrop({ x: 300, y: 520 }, panes, split, visibleColumns(split, BOTH), 'chat', false);
    expect(res?.action).toBe('tab-merge');
    expect(isNoOpDrop(split, 'chat', 'soundboard', 'split-top')).toBe(true);
  });

  it('offers tab-move over the other tab of its own group only', () => {
    const own: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];
    const rects: DropTab[] = [
      { panel: 'chat', rect: { left: 0, top: 0, width: 50, height: 20 } },
      { panel: 'soundboard', rect: { left: 50, top: 0, width: 50, height: 20 } },
    ];
    expect(hitTestDrop({ x: 70, y: 10 }, [], own, visibleColumns(own, BOTH), 'chat', false, rects)).toEqual({
      action: 'tab-move',
      targetPanel: 'soundboard',
      ghostRect: rects[1].rect,
    });
    expect(hitTestDrop({ x: 20, y: 10 }, [], own, visibleColumns(own, BOTH), 'chat', false, rects)).toBeNull();
    expect(hitTestDrop({ x: 70, y: 10 }, [], SIDE_BY_SIDE, visibleColumns(SIDE_BY_SIDE, BOTH), 'chat', false, rects)).toBeNull();
  });

  it('flips column-before and column-after when mirrored', () => {
    const single: DropPane[] = [{ panel: 'soundboard', rect: soundRect, columnRect: soundRect }];
    expect(hitTestDrop({ x: 150, y: 750 }, single, split, visibleColumns(split, BOTH), 'chat', false)?.action).toBe('column-before');
    expect(hitTestDrop({ x: 150, y: 750 }, single, split, visibleColumns(split, BOTH), 'chat', true)?.action).toBe('column-after');
  });
});
