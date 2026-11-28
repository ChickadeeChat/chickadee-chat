// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { computeChevronPosition, snapToBar } from './ChevronMenu';

// Minimal DOMRect stub: computeChevronPosition only reads top/left/width.
const rect = (top: number, left: number, width: number): DOMRect =>
  ({ top, left, width } as DOMRect);

describe('computeChevronPosition', () => {
  it('centers the menu over the anchor and sits above it', () => {
    // anchor centered at x=500 (left 460, width 80 → center 500), width 280 → left 360
    const { left, bottom } = computeChevronPosition(rect(900, 460, 80), 280, 1000, 1000);
    expect(left).toBe(360);
    expect(bottom).toBe(1000 - 900 + 8); // 108
  });

  it('clamps to the left edge (min 8)', () => {
    // anchor near the left; centered would be negative → clamp to 8
    const { left } = computeChevronPosition(rect(900, 0, 40), 280, 1000, 1000);
    expect(left).toBe(8);
  });

  it('clamps to the right edge (max viewport - width - 8)', () => {
    // anchor near the right edge; centered would overflow → clamp
    const { left } = computeChevronPosition(rect(900, 980, 40), 280, 1000, 1000);
    expect(left).toBe(1000 - 280 - 8); // 712
  });

  it('derives bottom from the viewport height and anchor top', () => {
    const { bottom } = computeChevronPosition(rect(720, 100, 80), 240, 1280, 800);
    expect(bottom).toBe(800 - 720 + 8); // 88
  });

  it('opens below the anchor and derives top from the anchor bottom when placement is "below"', () => {
    // anchor: top 40, height implied via rect() stub has no bottom; build one with bottom directly.
    const anchorRect = { top: 40, bottom: 72, left: 460, width: 80 } as DOMRect;
    const { top, bottom } = computeChevronPosition(anchorRect, 280, 1000, 1000, 'below');
    expect(top).toBe(72 + 8); // 80
    expect(bottom).toBeUndefined();
  });

  it('shares the same horizontal clamp for "below" as for "above"', () => {
    // Same clamp scenario as the left-edge-clamp case above, just opening downward.
    const anchorRect = { top: 900, bottom: 940, left: 0, width: 40 } as DOMRect;
    const { left } = computeChevronPosition(anchorRect, 280, 1000, 1000, 'below');
    expect(left).toBe(8);
  });

  it('flips below when there is no room above, and back above when there is none below', () => {
    const high = { top: 100, bottom: 132, left: 460, width: 80 } as DOMRect;
    expect(computeChevronPosition(high, 280, 1000, 1000, 'above', 320)).toEqual({ left: 360, top: 140 });
    const low = { top: 900, bottom: 932, left: 460, width: 80 } as DOMRect;
    expect(computeChevronPosition(low, 280, 1000, 1000, 'below', 320)).toEqual({ left: 360, bottom: 108 });
  });

  it('opens to the left and vertically centers on the anchor when placement is "left"', () => {
    const anchorRect = { top: 400, height: 40, left: 600, width: 32 } as DOMRect;
    const { left, top, bottom } = computeChevronPosition(anchorRect, 272, 1000, 1000, 'left', 300);
    expect(left).toBe(600 - 272 - 8); // 320
    expect(top).toBe(420 - 150); // 270 (vertically centered on anchor Y=420)
    expect(bottom).toBeUndefined();
  });
});

describe('snapToBar', () => {
  const bar = (top: number, bottom: number): DOMRect => ({ top, bottom } as DOMRect);

  it('opens upward 8px above a bar at the bottom', () => {
    expect(snapToBar(bar(728, 792), 800)).toEqual({ bottom: 800 - 728 + 8 });
  });

  it('opens downward 8px under a bar on top', () => {
    expect(snapToBar(bar(8, 72), 800)).toEqual({ top: 80 });
  });

  it('follows a taller dock bar', () => {
    expect(snapToBar(bar(600, 800), 800)).toEqual({ bottom: 208 });
    expect(snapToBar(bar(0, 200), 800)).toEqual({ top: 208 });
  });
});
