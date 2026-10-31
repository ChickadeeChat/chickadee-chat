import type { RatePolicy } from './rateLimit';
import { sanitizeChatId } from './sanitize';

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

/** A uint32 draw as a face of 1..sides, or null in the uneven tail above the last whole multiple of `sides`, since modulo alone favours low faces. */
const face = (word: number, sides: number): number | null => (word < 2 ** 32 - (2 ** 32 % sides) ? (word % sides) + 1 : null);

export function secureRandomInt(sides: number): number {
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const f = face(buf[0]!, sides);
    if (f !== null) return f;
  }
}

/** What a sealed roll carries: the roller's seed, which the server never sees, and the dice asked for. */
export interface RollBody {
  /** Base64 of `ROLL_SEED_BYTES`. */
  seed: string;
  spec: DiceSpec;
  replyTo?: string;
}

export const ROLL_SEED_BYTES = 32;
export const ROLL_NONCE_BYTES = 16;

const base64Of = (bytes: number): RegExp => {
  const pad = (3 - (bytes % 3)) % 3;
  return new RegExp(`^[A-Za-z0-9+/]{${Math.ceil(bytes / 3) * 4 - pad}}={${pad}}$`);
};
const SEED = base64Of(ROLL_SEED_BYTES);
const NONCE = base64Of(ROLL_NONCE_BYTES);

/** An opened roll box, still peer input, held to the spec's bounds and a full-length seed. */
export function sanitizeRollBody(value: unknown): RollBody | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const spec = sanitizeDiceSpec(r.spec);
  if (!spec || typeof r.seed !== 'string' || !SEED.test(r.seed)) return null;
  const replyTo = sanitizeChatId(r.replyTo);
  return { seed: r.seed, spec, ...(replyTo ? { replyTo } : {}) };
}

/** The server's nonce as base64 of exactly `ROLL_NONCE_BYTES`, or undefined. */
export const sanitizeRollNonce = (value: unknown): string | undefined => (typeof value === 'string' && NONCE.test(value) ? value : undefined);

/**
 * The dice a sealed roll landed on: an HMAC-SHA-256 stream keyed by the roller's seed over the server's
 * nonce and a block counter, drawn by `face`. The roller cannot grind it, since the box leaves before the
 * nonce exists, and the server cannot read it, since it never sees the seed.
 */
export async function rollFromSeed(spec: DiceSpec, seed: Uint8Array<ArrayBuffer>, nonce: Uint8Array<ArrayBuffer>): Promise<number[]> {
  const key = await crypto.subtle.importKey('raw', seed, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const input = new Uint8Array(nonce.length + 4);
  input.set(nonce);
  const values: number[] = [];
  for (let block = 0; values.length < spec.count; block++) {
    new DataView(input.buffer).setUint32(nonce.length, block);
    const words = new DataView(await crypto.subtle.sign('HMAC', key, input));
    for (let i = 0; i < words.byteLength && values.length < spec.count; i += 4) {
      const f = face(words.getUint32(i), spec.sides);
      if (f !== null) values.push(f);
    }
  }
  return values;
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
