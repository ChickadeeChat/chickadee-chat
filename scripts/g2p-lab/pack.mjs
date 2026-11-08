// Builds the voice pack (Kitten nano + our pronunciation data) into .cache/voice-pack/ and writes the manifest
// the desktop app pins: apps/desktop/src/main/voicePack.json. Publish with scripts/publish-voice-pack.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { kittenDir } from './tools.mjs';
import { readNpz } from './npz.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const cache = path.join(here, '.cache');
const data = path.join(here, 'data');
const out = path.join(cache, 'voice-pack');
const manifestPath = path.join(here, '../../apps/desktop/src/main/voicePack.json');
const model = path.join(kittenDir, 'nano-0.8-fp32');
const ortBin = path.join(here, '../../node_modules/onnxruntime-node/bin/napi-v6/win32/x64');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const put = (name, bytes) => fs.writeFileSync(path.join(out, name), bytes);
const f32 = (arrays) => Buffer.concat(arrays.map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));

// The symbol list as Kitten builds it, duplicates kept: the app maps symbol -> LAST index, as Kitten's dict does.
const src = fs.readFileSync(path.join(kittenDir, 'onnx_model.py'), 'utf8');
const lit = (name) => src.match(new RegExp(`${name} = (["'])(.*?)\\1\\n`))[2];
const symbols = [lit('_pad'), ...Array.from(lit('_punctuation')), ...Array.from(lit('_letters')), ...Array.from(lit('_letters_ipa'))];

const cfg = JSON.parse(fs.readFileSync(path.join(model, 'config.json'), 'utf8'));
const tables = readNpz(path.join(model, 'voices.npz'));
// The speed pace.mjs measured for 165 words a minute (Kitten's own speed priors leave most voices far slower).
const STOCK_SPEEDS = { Bella: 1.44, Jasper: 1.0, Luna: 1.19, Bruno: 0.96, Rosie: 1.15, Hugo: 1.04, Kiki: 0.96, Leo: 1.28 };
// Our voices: row-by-row blends of Kitten's style tables, which the app makes as it renders, so a Custom voice can
// blend the same tables. Each has its own measured speed, because a blend's pace is only near the weighted one.
const BLENDS = [
  { alias: 'Rose', mix: { Bella: 0.3, Rosie: 0.7 }, speed: 1.27 },
  { alias: 'Lilly', mix: { Luna: 0.3, Kiki: 0.7 }, speed: 1.03 },
  { alias: 'Julian', mix: { Leo: 0.3, Bruno: 0.7 }, speed: 1.08 },
  { alias: 'Milo', mix: { Jasper: 0.3, Hugo: 0.7 }, speed: 1.05 },
];
const table = (alias) => tables[cfg.voice_aliases[alias]];
const [styleRows, styleDim] = table('Bella').shape;
const stock = Object.keys(cfg.voice_aliases).map((alias) => {
  const [rows, dim] = table(alias).shape;
  if (rows !== styleRows || dim !== styleDim) throw new Error(`${alias}: style table ${rows}x${dim}, expected ${styleRows}x${styleDim}`);
  if (!STOCK_SPEEDS[alias]) throw new Error(`${alias}: no measured speed`);
  return { alias, speed: STOCK_SPEEDS[alias] };
});
const voices = BLENDS.map(({ alias, mix, speed }) => ({
  alias,
  id: Object.entries(mix).map(([a, w]) => `${a}*${w}`).join('+'),
  speed,
}));

fs.copyFileSync(path.join(model, 'model.onnx'), path.join(out, 'model.onnx'));
put('voices.bin', f32(stock.map(({ alias }) => table(alias).data)));
put('kitten.json', JSON.stringify({ sampleRate: 24000, trim: 5000, symbols, styleRows, styleDim, stock, voices }));

const g2p = readNpz(path.join(cache, 'g2p_en.npz'));
let offset = 0;
const index = Object.entries(g2p).map(([name, { shape, data: d }]) => {
  const entry = { name, shape, offset };
  offset += d.length;
  return entry;
});
put('g2p_en.bin', f32(Object.values(g2p).map((a) => a.data)));
put('g2p_en.json', JSON.stringify(index));

for (const [from, name] of [
  [path.join(cache, 'cmudict.dict'), 'cmudict.dict'],
  [path.join(cache, 'homographs.en'), 'homographs.en'],
  [path.join(data, 'weak.json'), 'weak.json'],
  [path.join(data, 'joins.txt'), 'joins.txt'],
  [path.join(cache, 'kitten.LICENSE'), 'LICENSE-kitten.txt'],
  [path.join(cache, 'cmudict.LICENSE'), 'LICENSE-cmudict.txt'],
  [path.join(cache, 'g2p_en.LICENSE'), 'LICENSE-g2p_en.txt'],
  // The engine's native half, from the app's exact-pinned onnxruntime-node: the binding must match its JS.
  [path.join(ortBin, 'onnxruntime.dll'), 'onnxruntime.dll'],
  [path.join(ortBin, 'onnxruntime_binding.node'), 'onnxruntime_binding.node'],
]) {
  fs.copyFileSync(from, path.join(out, name));
}

const files = fs
  .readdirSync(out)
  .sort()
  .map((name) => {
    const bytes = fs.readFileSync(path.join(out, name));
    return { name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
fs.writeFileSync(manifestPath, `${JSON.stringify({ files }, null, 2)}\n`);

for (const f of files) console.log(`${f.bytes.toLocaleString().padStart(12)}  ${f.name}`);
console.log(`${files.reduce((n, f) => n + f.bytes, 0).toLocaleString().padStart(12)}  total`);
