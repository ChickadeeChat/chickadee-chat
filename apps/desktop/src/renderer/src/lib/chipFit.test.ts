import { describe, expect, it } from 'vitest';
import { fitChips } from './chipFit';

const chips = (n: number, w = 40): number[] => Array.from({ length: n }, () => w);

describe('fitChips', () => {
  // A 100px line holds two 40px chips (40 + 10 + 40 = 90).
  it('shows every chip when they fit in three lines', () => {
    expect(fitChips(chips(6), 100, 10, 20)).toBe(6);
  });

  it('reserves a slot for +N once they overflow', () => {
    // Six chips fill three lines, so +N needs a fourth: the sixth gives way, and the fifth leaves line 3 room for it.
    expect(fitChips(chips(7), 100, 10, 20)).toBe(5);
  });

  it('pushes one more chip out when +N is wider than the gap left on line 3', () => {
    expect(fitChips(chips(7), 100, 10, 20)).toBe(5);
    expect(fitChips(chips(7), 100, 10, 70)).toBe(4);
  });

  it('gives a chip wider than the line a line of its own', () => {
    expect(fitChips([150, 40, 40, 40], 100, 10, 20)).toBe(4);
    expect(fitChips(chips(4, 150), 100, 10, 20)).toBe(2);
  });

  it('fits everything when nothing has been laid out yet', () => {
    expect(fitChips([0, 0, 0, 0, 0, 0, 0, 0], 0, 0, 0)).toBe(8);
  });

  it('shows nothing for no chips', () => {
    expect(fitChips([], 100, 10, 20)).toBe(0);
  });
});
