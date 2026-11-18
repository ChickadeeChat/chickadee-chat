import { describe, expect, it } from 'vitest';
import { nextHostIndex } from './hostWalk';

describe('nextHostIndex', () => {
  it('advances, and wraps to 0 past the ceiling', () => {
    expect(nextHostIndex(0, 3, 2)).toBe(1);
    expect(nextHostIndex(1, 3, 2)).toBe(2);
    expect(nextHostIndex(2, 3, 2)).toBe(0);
  });

  it('stays within the ceiling, and on 0 for no hosts or one', () => {
    expect(nextHostIndex(1, 3, 1)).toBe(0);
    expect(nextHostIndex(0, 3, 0)).toBe(0);
    expect(nextHostIndex(0, 0, 0)).toBe(0);
    expect(nextHostIndex(0, 1, 5)).toBe(0);
  });
});
