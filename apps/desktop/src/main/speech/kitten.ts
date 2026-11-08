// Kitten nano's inputs and output framing, over an injected runtime so the voice pack's files (or a test fake) are
// all it needs. Pure: no Node or Electron imports.
export interface KittenJson {
  sampleRate: number;
  /** Samples Kitten's wrapper drops off every clip's end. */
  trim: number;
  /** Duplicates kept: a symbol's id is its LAST index, as in Kitten's dict. */
  symbols: string[];
  styleRows: number;
  styleDim: number;
  /** The style tables in voices.bin, in order, each with the speed that reaches 165 words a minute. */
  stock: { alias: string; speed: number }[];
  /** Named blends of `stock`: `id` is the recipe, as in `render`. */
  voices: { alias: string; id: string; speed: number }[];
}

export type KittenRun = (ids: number[], style: Float32Array, speed: number) => Promise<Float32Array>;

const TOKEN = /[\p{L}\p{N}\p{M}_ː]+|[^\p{L}\p{N}\p{M}_\sː]/gu;

export function createKitten(config: KittenJson, voices: Float32Array, run: KittenRun) {
  const index = new Map<string, number>();
  config.symbols.forEach((symbol, i) => index.set(symbol, i));
  const table = config.styleRows * config.styleDim;

  function resolve(voice: string): { parts: { at: number; weight: number }[]; speed: number } {
    const named = config.voices.find((v) => v.alias === voice);
    const parts = (named?.id ?? voice).split('+').map((part) => {
      const [alias, weight] = part.split('*');
      const at = config.stock.findIndex((s) => s.alias === alias);
      const w = Number(weight);
      if (at < 0 || !(w >= 0 && w <= 1)) throw new Error(`unknown voice: ${voice}`);
      return { at, weight: w };
    });
    return { parts, speed: named?.speed ?? parts.reduce((sum, p) => sum + p.weight * config.stock[p.at].speed, 0) };
  }

  /** `voice` is a named voice or a recipe ("Leo*0.30+Bruno*0.70"); `length` picks the style row, as Kitten does by text length. */
  async function render(phonemes: string, length: number, voice: string, rate = 1): Promise<Float32Array> {
    const { parts, speed } = resolve(voice);
    // Start pad, the symbols, then Kitten's end marker (id 10, "…") and a pad.
    const ids = [0, ...Array.from((phonemes.match(TOKEN) ?? []).join(' ')).filter((c) => index.has(c)).map((c) => index.get(c)!), 10, 0];
    const row = Math.min(length, config.styleRows - 1) * config.styleDim;
    const style = new Float32Array(config.styleDim);
    for (const { at, weight } of parts) {
      const start = at * table + row;
      for (let i = 0; i < style.length; i += 1) style[i] += weight * voices[start + i];
    }
    const samples = await run(ids, style, speed * rate);
    return samples.subarray(0, Math.max(0, samples.length - config.trim));
  }

  return { voices: config.voices.map((v) => v.alias), render };
}

export type Kitten = ReturnType<typeof createKitten>;
