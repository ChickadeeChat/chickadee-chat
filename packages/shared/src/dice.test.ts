import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatRoll, parseDice, rollDice, sanitizeDiceRoll, sanitizeDiceSpec, secureRandomInt } from './dice';

describe('parseDice', () => {
  it.each([
    ['', 1, 20, 0],
    ['   ', 1, 20, 0],
    ['2d6', 2, 6, 0],
    ['2D6', 2, 6, 0],
    ['d20', 1, 20, 0],
    ['D20', 1, 20, 0],
    ['100', 1, 100, 0],
    ['1d20+5', 1, 20, 5],
    ['d8-2', 1, 8, -2],
    ['20', 1, 20, 0],
    ['50+3', 1, 50, 3],
    ['7-1', 1, 7, -1],
    [' 2 d 6 + 3 ', 2, 6, 3],
    ['20d1000+1000', 20, 1000, 1000],
    ['1d2-1000', 1, 2, -1000],
    ['1000', 1, 1000, 0],
    ['2', 1, 2, 0],
  ])('%j parses', (input, count, sides, modifier) => {
    expect(parseDice(input)).toEqual({ count, sides, modifier });
  });

  it.each(['0d6', '21d6', 'd1', '1', '0', '1001', 'd1001', '2d6+1001', '2d6-1001', '2d6+', '2d6-', 'abc', '2d6x', '2d', 'd', '+5', '2d6+1+1', '-3', '1.5', '2d6.5'])(
    '%j is rejected',
    (input) => {
      expect(parseDice(input)).toBeNull();
    },
  );
});

describe('sanitizeDiceSpec and sanitizeDiceRoll', () => {
  it("hold a spec off the wire to parseDice's bounds, as integers", () => {
    expect(sanitizeDiceSpec({ count: 20, sides: 1000, modifier: -1000, label: 'x' })).toEqual({ count: 20, sides: 1000, modifier: -1000 });
    for (const bad of [null, 'd6', { count: 21, sides: 6, modifier: 0 }, { count: 1, sides: 1, modifier: 0 }, { count: 1, sides: 6, modifier: 1001 }, { count: 1.5, sides: 6, modifier: 0 }, { count: 1, sides: 6 }]) {
      expect(sanitizeDiceSpec(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('keep a roll only with exactly one face of 1..sides per die', () => {
    const spec = { count: 2, sides: 6, modifier: 0 };
    expect(sanitizeDiceRoll({ spec, values: [1, 6] })).toEqual({ spec, values: [1, 6] });
    for (const values of [[1], [1, 6, 2], [0, 6], [1, 7], [1, 2.5], ['1', 6], 'x']) {
      expect(sanitizeDiceRoll({ spec, values }), JSON.stringify(values)).toBeNull();
    }
  });
});

describe('rollDice', () => {
  it('draws count values from the injected source', () => {
    const seen: number[] = [];
    let n = 0;
    const values = rollDice({ count: 3, sides: 6, modifier: 0 }, (sides) => {
      seen.push(sides);
      return ++n;
    });
    expect(values).toEqual([1, 2, 3]);
    expect(seen).toEqual([6, 6, 6]);
  });
});

describe('secureRandomInt', () => {
  afterEach(() => vi.restoreAllMocks());

  it('stays within 1..sides', () => {
    for (const sides of [2, 6, 20, 1000]) {
      for (let i = 0; i < 2000; i++) {
        const v = secureRandomInt(sides);
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(sides);
      }
    }
  });

  it('discards a draw at or above the rejection threshold', () => {
    const sides = 6;
    const limit = 2 ** 32 - (2 ** 32 % sides);
    const draws = [limit, 2 ** 32 - 1, 8];
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(((a: Uint32Array) => {
      a[0] = draws.shift()!;
      return a;
    }) as typeof crypto.getRandomValues);
    expect(secureRandomInt(sides)).toBe((8 % sides) + 1);
    expect(spy).toHaveBeenCalledTimes(3);
  });
});

describe('formatRoll', () => {
  it('formats the five shapes', () => {
    expect(formatRoll({ count: 1, sides: 20, modifier: 0 }, [17])).toBe('🎲 rolled 1d20: 17');
    expect(formatRoll({ count: 2, sides: 6, modifier: 0 }, [4, 3])).toBe('🎲 rolled 2d6: 4 + 3 = 7');
    expect(formatRoll({ count: 1, sides: 20, modifier: 5 }, [12])).toBe('🎲 rolled 1d20+5: 12 (+5) = 17');
    expect(formatRoll({ count: 2, sides: 6, modifier: 3 }, [4, 3])).toBe('🎲 rolled 2d6+3: 4 + 3 (+3) = 10');
    expect(formatRoll({ count: 1, sides: 20, modifier: -2 }, [12])).toBe('🎲 rolled 1d20-2: 12 (-2) = 10');
  });
});
