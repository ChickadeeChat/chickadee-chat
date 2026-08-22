import { describe, expect, it } from 'vitest';
import { computeContextMenuPosition } from './ContextMenu';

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

  it('honors a custom margin', () => {
    expect(computeContextMenuPosition(0, 0, 160, 120, VW, VH, 20)).toEqual({ left: 20, top: 20 });
  });
});
