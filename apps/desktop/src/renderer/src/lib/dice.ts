export interface DiceSpec {
  count: number;
  sides: number;
  modifier: number;
}

const MAX_COUNT = 20;
const MAX_SIDES = 1000;
const MAX_MODIFIER = 1000;

/** `NdM`, `dM` or a bare `M`, each with an optional `+K`/`-K`; empty is 1d20. Null when malformed or out of bounds. */
export function parseDice(spec: string): DiceSpec | null {
  const s = spec.replace(/\s+/g, '').toLowerCase();
  if (s === '') return { count: 1, sides: 20, modifier: 0 };
  const m = /^(?:(\d*)d)?(\d+)([+-]\d+)?$/.exec(s);
  if (!m) return null;
  const hasD = m[0].includes('d');
  const count = hasD && m[1] ? Number(m[1]) : 1;
  const sides = Number(m[2]);
  const modifier = m[3] ? Number(m[3]) : 0;
  if (count < 1 || count > MAX_COUNT || sides < 2 || sides > MAX_SIDES || Math.abs(modifier) > MAX_MODIFIER) return null;
  return { count, sides, modifier };
}

/** Uniform 1..sides; draws in the uneven tail above the last whole multiple of `sides` are discarded, since modulo alone favours low faces. */
export function secureRandomInt(sides: number): number {
  const limit = 2 ** 32 - (2 ** 32 % sides);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return (buf[0]! % sides) + 1;
  }
}

export function rollDice(spec: DiceSpec, randomInt: (sides: number) => number = secureRandomInt): number[] {
  return Array.from({ length: spec.count }, () => randomInt(spec.sides));
}

export function formatRoll(spec: DiceSpec, values: number[]): string {
  const { count, sides, modifier } = spec;
  const mod = modifier === 0 ? '' : modifier > 0 ? `+${modifier}` : `${modifier}`;
  const head = `🎲 rolled ${count}d${sides}${mod}:`;
  const sum = values.reduce((a, b) => a + b, 0);
  if (modifier === 0) return count === 1 ? `${head} ${sum}` : `${head} ${values.join(' + ')} = ${sum}`;
  return `${head} ${values.join(' + ')} (${mod}) = ${sum + modifier}`;
}
