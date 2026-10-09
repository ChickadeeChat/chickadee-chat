import { describe, expect, it } from 'vitest';
import {
  applyDropAction,
  calculate16to9StageReflow,
  clampSplitRatio,
  removePanelFromLayout,
  removePanelFromSlot,
  resolveDropTarget,
  type BentoLayoutState,
  type BentoSlot,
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

  it('detects top 25% as split-top', () => {
    const res = resolveDropTarget({ x: 300, y: 150 }, targetRect);
    expect(res).not.toBeNull();
    expect(res?.action).toBe('split-top');
    expect(res?.ghostRect).toEqual({ left: 100, top: 100, width: 400, height: 300 });
  });

  it('detects bottom 25% as split-bottom', () => {
    const res = resolveDropTarget({ x: 300, y: 650 }, targetRect);
    expect(res).not.toBeNull();
    expect(res?.action).toBe('split-bottom');
    expect(res?.ghostRect).toEqual({ left: 100, top: 400, width: 400, height: 300 });
  });

  it('detects left 25% as dock-left', () => {
    const res = resolveDropTarget({ x: 150, y: 400 }, targetRect);
    expect(res).not.toBeNull();
    expect(res?.action).toBe('dock-left');
    expect(res?.ghostRect).toEqual({ left: 100, top: 100, width: 200, height: 600 });
  });

  it('detects right 25% as dock-right', () => {
    const res = resolveDropTarget({ x: 450, y: 400 }, targetRect);
    expect(res).not.toBeNull();
    expect(res?.action).toBe('dock-right');
    expect(res?.ghostRect).toEqual({ left: 300, top: 100, width: 200, height: 600 });
  });

  it('detects center box as tab-merge', () => {
    const res = resolveDropTarget({ x: 300, y: 400 }, targetRect);
    expect(res).not.toBeNull();
    expect(res?.action).toBe('tab-merge');
    expect(res?.ghostRect).toEqual(targetRect);
  });

  it('returns null when pointer is far outside rect', () => {
    const res = resolveDropTarget({ x: 900, y: 900 }, targetRect);
    expect(res).toBeNull();
  });
});

describe('removePanelFromSlot and removePanelFromLayout', () => {
  it('removes panel from single slot', () => {
    const slot: BentoSlot = { type: 'single', panel: 'chat' };
    expect(removePanelFromSlot(slot, 'chat')).toBeNull();
    expect(removePanelFromSlot(slot, 'soundboard')).toEqual(slot);
  });

  it('collapses split slot into single when one is removed', () => {
    const slot: BentoSlot = { type: 'split', direction: 'vertical', ratio: 0.5, top: 'chat', bottom: 'soundboard' };
    expect(removePanelFromSlot(slot, 'chat')).toEqual({ type: 'single', panel: 'soundboard' });
    expect(removePanelFromSlot(slot, 'soundboard')).toEqual({ type: 'single', panel: 'chat' });
  });

  it('collapses 2-item tabs into single slot when one is removed', () => {
    const slot: BentoSlot = { type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] };
    expect(removePanelFromSlot(slot, 'chat')).toEqual({ type: 'single', panel: 'soundboard' });
  });

  it('removes panel from layout', () => {
    const layout: BentoLayoutState = {
      left: { type: 'single', panel: 'chat' },
      right: { type: 'single', panel: 'soundboard' },
    };
    const next = removePanelFromLayout(layout, 'chat');
    expect(next.left).toBeNull();
    expect(next.right).toEqual({ type: 'single', panel: 'soundboard' });
  });
});

describe('applyDropAction', () => {
  const initial: BentoLayoutState = {
    left: null,
    right: { type: 'single', panel: 'chat' },
  };

  it('does nothing when dragged is same as target', () => {
    expect(applyDropAction(initial, 'chat', 'chat', 'tab-merge')).toBe(initial);
  });

  it('merges into tabs on tab-merge', () => {
    const res = applyDropAction(initial, 'soundboard', 'chat', 'tab-merge');
    expect(res.right).toEqual({
      type: 'tabs',
      active: 'soundboard',
      tabs: ['chat', 'soundboard'],
    });
  });

  it('splits vertically with split-top', () => {
    const res = applyDropAction(initial, 'soundboard', 'chat', 'split-top');
    expect(res.right).toEqual({
      type: 'split',
      direction: 'vertical',
      ratio: 0.5,
      top: 'soundboard',
      bottom: 'chat',
    });
  });

  it('splits vertically with split-bottom', () => {
    const res = applyDropAction(initial, 'soundboard', 'chat', 'split-bottom');
    expect(res.right).toEqual({
      type: 'split',
      direction: 'vertical',
      ratio: 0.5,
      top: 'chat',
      bottom: 'soundboard',
    });
  });

  it('docks to opposite side with dock-left', () => {
    const res = applyDropAction(initial, 'soundboard', 'chat', 'dock-left');
    expect(res.left).toEqual({ type: 'single', panel: 'soundboard' });
    expect(res.right).toEqual({ type: 'single', panel: 'chat' });
  });
});

describe('calculate16to9StageReflow', () => {
  it('locks 16:9 aspect ratio and yields absorbing margin when width is available', () => {
    const result = calculate16to9StageReflow({
      viewportWidth: 1600,
      viewportHeight: 720,
      dockedPanelsWidth: 320,
    });
    // Available width = 1280. For height 720, 16:9 width is 1280.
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
    // Available width = 1600. Ideal 16:9 width for 720 is 1280.
    expect(result.stageWidth).toBe(1280);
    expect(result.absorbingMargin).toBe(320);
  });

  it('clamps to available width when viewport is narrow', () => {
    const result = calculate16to9StageReflow({
      viewportWidth: 800,
      viewportHeight: 720,
      dockedPanelsWidth: 300,
    });
    // Available width = 500. Ideal for 720 is 1280 > 500, so clamp to 500.
    expect(result.stageWidth).toBe(500);
    expect(result.stageHeight).toBe(Math.round(500 * (9 / 16)));
    expect(result.absorbingMargin).toBe(0);
  });
});
