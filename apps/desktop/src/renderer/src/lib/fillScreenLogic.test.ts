import { describe, expect, it } from 'vitest';
import { DEFAULT_REVEAL_ZONE_PX, shouldRevealControlBar } from './fillScreenLogic';

describe('shouldRevealControlBar', () => {
  it('reveals when the pointer is within the zone of the bottom edge', () => {
    expect(shouldRevealControlBar(950, 1000, 90)).toBe(true);
  });

  it('does not reveal when the pointer is above the zone', () => {
    expect(shouldRevealControlBar(500, 1000, 90)).toBe(false);
  });

  it('does not reveal exactly at the zone boundary', () => {
    expect(shouldRevealControlBar(910, 1000, 90)).toBe(false);
  });

  it('reveals just inside the zone boundary', () => {
    expect(shouldRevealControlBar(911, 1000, 90)).toBe(true);
  });

  it('reveals at the very bottom edge', () => {
    expect(shouldRevealControlBar(1000, 1000, 90)).toBe(true);
  });

  it('uses the default zone size when none is given', () => {
    expect(shouldRevealControlBar(1000 - DEFAULT_REVEAL_ZONE_PX + 1, 1000)).toBe(true);
    expect(shouldRevealControlBar(1000 - DEFAULT_REVEAL_ZONE_PX - 1, 1000)).toBe(false);
  });

  it('handles a mouseY past the window bottom (negative delta) as revealed', () => {
    expect(shouldRevealControlBar(1050, 1000, 90)).toBe(true);
  });
});
