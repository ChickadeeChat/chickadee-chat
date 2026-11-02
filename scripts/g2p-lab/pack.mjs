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
const voices = Object.entries(cfg.voice_aliases).map(([alias, id]) => ({ alias, id, speed: cfg.speed_priors[id] ?? 1 }));
const [styleRows, styleDim] = tables[voices[0].id].shape;
for (const v of voices) {
  const [rows, dim] = tables[v.id].shape;
  if (rows !== styleRows || dim !== styleDim) throw new Error(`${v.id}: style table ${rows}x${dim}, expected ${styleRows}x${styleDim}`);
}

fs.copyFileSync(path.join(model, 'model.onnx'), path.join(out, 'model.onnx'));
put('voices.bin', f32(voices.map((v) => tables[v.id].data)));
put('kitten.json', JSON.stringify({ sampleRate: 24000, trim: 5000, symbols, styleRows, styleDim, voices }));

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
