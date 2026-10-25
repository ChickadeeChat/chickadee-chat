import type { RatePolicy } from './rateLimit';

export interface DiceSpec {
  count: number;
  sides: number;
  modifier: number;
}

/** A server roll: the dice asked for and the face each one landed on. */
export interface DiceRoll {
  spec: DiceSpec;
  values: number[];
}

const MAX_COUNT = 20;
const MAX_SIDES = 1000;
const MAX_MODIFIER = 1000;

/** Per user, on the client before it sends and on the server, which drops what a patched client sends past it. */
export const ROLL_POLICY: RatePolicy = { floorMs: 0, burst: 3, refillMs: 2_000 };

const inBounds = ({ count, sides, modifier }: DiceSpec): boolean =>
  count >= 1 && count <= MAX_COUNT && sides >= 2 && sides <= MAX_SIDES && Math.abs(modifier) <= MAX_MODIFIER;

/** `NdM`, `dM` or a bare `M`, each with an optional `+K`/`-K`; empty is 1d20. Null when malformed or out of bounds. */
export function parseDice(spec: string): DiceSpec | null {
  const s = spec.replace(/\s+/g, '').toLowerCase();
  if (s === '') return { count: 1, sides: 20, modifier: 0 };
  const m = /^(?:(\d*)d)?(\d+)([+-]\d+)?$/.exec(s);
  if (!m) return null;
  const hasD = m[0].includes('d');
  const parsed = { count: hasD && m[1] ? Number(m[1]) : 1, sides: Number(m[2]), modifier: m[3] ? Number(m[3]) : 0 };
  return inBounds(parsed) ? parsed : null;
}

/** A spec off the wire or the disk, held to `parseDice`'s bounds. */
export function sanitizeDiceSpec(value: unknown): DiceSpec | null {
  if (typeof value !== 'object' || value === null) return null;
  const { count, sides, modifier } = value as Record<string, unknown>;
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(sides) || !Number.isSafeInteger(modifier)) return null;
  const spec = { count, sides, modifier } as DiceSpec;
  return inBounds(spec) ? spec : null;
}

/** A roll whose values are exactly `spec.count` faces of `1..spec.sides`, or null. */
export function sanitizeDiceRoll(value: unknown): DiceRoll | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const spec = sanitizeDiceSpec(r.spec);
  const { values } = r;
  if (!spec || !Array.isArray(values) || values.length !== spec.count) return null;
  return values.every((v) => Number.isSafeInteger(v) && v >= 1 && v <= spec.sides) ? { spec, values: [...values] } : null;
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
