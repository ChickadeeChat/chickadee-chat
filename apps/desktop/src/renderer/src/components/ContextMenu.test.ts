// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { computeContextMenuPosition, computeFlyoutPosition, contextMenuAnchor, headedForFlyout } from './ContextMenu';

const VW = 1000;
const VH = 800;
const place = (x: number, y: number, w = 160, h = 120): { left: number; top: number } =>
  computeContextMenuPosition(x, y, w, h, VW, VH);

describe('computeContextMenuPosition', () => {
  it('hangs down-right from the cursor when there is room', () => {
    expect(place(100, 200)).toEqual({ left: 100, top: 200 });
  });

  it('flips left when it would overflow the right edge', () => {
    // 900 + 160 > 1000, so it opens to the left of the cursor instead.
    expect(place(900, 200).left).toBe(740);
  });

  it('flips up when it would overflow the bottom edge', () => {
    // The case that matters for chat: the newest messages sit at the panel's
    // bottom edge, which is exactly where a right-click lands.
    expect(place(100, 760).top).toBe(640);
  });

  it('flips on both axes at once', () => {
    expect(place(950, 780)).toEqual({ left: 790, top: 660 });
  });

  it('keeps a menu on screen when the cursor is at the very edge', () => {
    const topLeft = place(0, 0);
    expect(topLeft.left).toBeGreaterThanOrEqual(8);
    expect(topLeft.top).toBeGreaterThanOrEqual(8);

    const bottomRight = place(VW, VH);
    expect(bottomRight.left + 160).toBeLessThanOrEqual(VW - 8);
    expect(bottomRight.top + 120).toBeLessThanOrEqual(VH - 8);
  });

  it('starts a menu taller than the viewport on screen rather than above it', () => {
    const tall = computeContextMenuPosition(500, 400, 160, 2000, VW, VH);
    expect(tall.top).toBe(8);
  });

  it('flips up to end at flipY, so a menu button stays uncovered', () => {
    expect(computeContextMenuPosition(100, 760, 160, 120, VW, VH, 8, 728).top).toBe(608);
  });

  it('honors a custom margin', () => {
    expect(computeContextMenuPosition(0, 0, 160, 120, VW, VH, 20)).toEqual({ left: 20, top: 20 });
  });
});

describe('computeFlyoutPosition', () => {
  const row = { left: 100, top: 200, right: 300, bottom: 230 };
  const fly = (vw: number, vh = VH, h = 120): { left: number; top: number } =>
    computeFlyoutPosition(row, 180, h, vw, vh);

  it('opens to the right of the row, aligned with its top', () => {
    expect(fly(VW)).toEqual({ left: 304, top: 200 });
  });

  it('flips left when the right side would overflow', () => {
    const wide = { left: 300, top: 200, right: 500, bottom: 230 };
    expect(computeFlyoutPosition(wide, 180, 120, 600, VH)).toEqual({ left: 300 - 4 - 180, top: 200 });
  });

  it('pins to the right edge flush below the row when neither side fits', () => {
    const dock = computeFlyoutPosition({ left: 8, top: 50, right: 264, bottom: 80 }, 180, 120, 272, VH);
    expect(dock).toEqual({ left: 272 - 180 - 8, top: 80 });
  });

  it('goes above the row in the dock when there is no room below', () => {
    const low = computeFlyoutPosition({ left: 8, top: 700, right: 264, bottom: 730 }, 180, 120, 272, VH);
    expect(low.top).toBe(700 - 120);
  });

  it('clamps the bottom so the flyout stays on screen', () => {
    expect(fly(VW, 300).top).toBe(300 - 120 - 8);
    expect(fly(VW, 100).top).toBe(8);
  });
});

describe('headedForFlyout', () => {
  const apex = { x: 100, y: 210 };
  const right = { left: 304, right: 484, top: 200, bottom: 320 };

  it('accepts a diagonal move into the flyout', () => {
    expect(headedForFlyout(apex, { x: 200, y: 240 }, right)).toBe(true);
  });

  it('rejects a move straight or steeply to a sibling row', () => {
    expect(headedForFlyout(apex, { x: 100, y: 240 }, right)).toBe(false);
    expect(headedForFlyout(apex, { x: 110, y: 240 }, right)).toBe(false);
    expect(headedForFlyout(apex, { x: 150, y: 190 }, right)).toBe(false);
  });

  it('rejects a move away from the flyout', () => {
    expect(headedForFlyout(apex, { x: 50, y: 215 }, right)).toBe(false);
  });

  it('works for a flyout on the left', () => {
    const left = { left: 0, right: 80, top: 200, bottom: 320 };
    expect(headedForFlyout(apex, { x: 90, y: 225 }, left)).toBe(true);
    expect(headedForFlyout(apex, { x: 110, y: 225 }, left)).toBe(false);
  });

  it('gives no protection when the flyout is directly above or below the pointer', () => {
    expect(headedForFlyout(apex, { x: 120, y: 240 }, { left: 84, right: 264, top: 240, bottom: 360 })).toBe(false);
  });
});

describe('contextMenuAnchor', () => {
  const at = (clientX: number, clientY: number) =>
    contextMenuAnchor({
      clientX,
      clientY,
      currentTarget: {
        getBoundingClientRect: () => ({ left: 100, top: 50, right: 300, bottom: 150 }),
      },
    });

  it('keeps the pointer position for a right-click inside the element', () => {
    expect(at(180, 90)).toEqual({ x: 180, y: 90 });
  });

  it('accepts a click exactly on the element edge', () => {
    expect(at(100, 50)).toEqual({ x: 100, y: 50 });
    expect(at(300, 150)).toEqual({ x: 300, y: 150 });
  });

  it('falls back to the bottom-left corner for a keyboard-invoked menu at 0,0', () => {
    expect(at(0, 0)).toEqual({ x: 100, y: 150 });
  });

  it('falls back when only one axis is outside the element', () => {
    expect(at(180, 400)).toEqual({ x: 100, y: 150 });
    expect(at(900, 90)).toEqual({ x: 100, y: 150 });
  });
});
