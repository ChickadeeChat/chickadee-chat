// A/B: Kitten nano speaking the same lines from eSpeak's phonemes and from ours, one WAV per line per source.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { cache, kittenDir as kdir, loadOrt, phonemize } from './tools.mjs';
import { sentenceChunks } from './g2p.mjs';

const ort = await loadOrt();
const model = path.join(kdir, 'nano-0.8-fp32');
const cfg = JSON.parse(fs.readFileSync(path.join(model, 'config.json'), 'utf8'));

const src = fs.readFileSync(path.join(kdir, 'onnx_model.py'), 'utf8');
const lit = (name) => src.match(new RegExp(`${name} = (["'])(.*?)\\1\\n`))[2];
const symbols = [lit('_pad'), ...Array.from(lit('_punctuation')), ...Array.from(lit('_letters')), ...Array.from(lit('_letters_ipa'))];
const index = new Map();
symbols.forEach((s, i) => index.set(s, i));

function readNpz(file) {
  const buf = fs.readFileSync(file);
  let eocd = buf.length - 22;
  while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0, count = buf.readUInt16LE(eocd + 10); i < count; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen).replace(/\.npy$/, '');
    p += 46 + nameLen + extra + comment;
    const ls = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    let d = buf.subarray(ls, ls + csize);
    if (method === 8) d = zlib.inflateRawSync(d);
    const hl = d[6] === 1 ? d.readUInt16LE(8) : d.readUInt32LE(8), hs = d[6] === 1 ? 10 : 12;
    const shape = d.toString('latin1', hs, hs + hl).match(/'shape': \(([^)]*)\)/)[1].split(',').filter((x) => x.trim()).map(Number);
    const body = d.subarray(hs + hl);
    out[name] = { shape, data: new Float32Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)) };
  }
  return out;
}
const voices = readNpz(path.join(model, 'voices.npz'));
const session = await ort.InferenceSession.create(path.join(model, 'model.onnx'), { intraOpNumThreads: 1, interOpNumThreads: 1 });

// The text's clause punctuation, in order, so both sources get it back the way Kitten's preserve_punctuation does.
const puncts = (t) => t.match(/[,.!?;:]+/g) ?? [];
function assemble(chunks, text) {
  const p = puncts(text);
  return chunks.map((c, i) => `${c}${p[i] ?? ''}`).join(' ');
}

async function speak(phonemes, text, alias) {
  const voice = cfg.voice_aliases[alias];
  const parts = phonemes.match(/[\p{L}\p{N}\p{M}_ː]+|[^\p{L}\p{N}\p{M}_\sː]/gu) ?? [];
  const ids = [0, ...Array.from(parts.join(' ')).filter((c) => index.has(c)).map((c) => index.get(c)), 10, 0];
  const v = voices[voice], dim = v.shape[1], ref = Math.min(text.length, v.shape[0] - 1);
  const out = await session.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    style: new ort.Tensor('float32', v.data.slice(ref * dim, ref * dim + dim), [1, dim]),
    speed: new ort.Tensor('float32', Float32Array.from([cfg.speed_priors[voice] ?? 1]), [1]),
  });
  const a = out[session.outputNames[0]].data;
  return a.subarray(0, Math.max(0, a.length - 5000));
}

function wav(file, a) {
  const b = Buffer.alloc(44 + a.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + a.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(a.length * 2, 40);
  a.forEach((s, i) => b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 2));
  fs.writeFileSync(file, b);
}

const LINES = [
  "Anyone up for another round in ten minutes?",
  "I'm going to make some coffee, anyone want one?",
  "Hold on, my cat is walking across the keyboard.",
  "Is it just me or is the audio cutting out?",
  "Thanks for waiting, I had to restart my computer.",
  "The weather is terrible today, it has been raining since noon.",
  "I bought a new keyboard and it is so much better.",
  "Everything seems to be working fine now.",
  // Chat-specific: eSpeak has no good reading here (it says "face" for 😂), so ours is the one to judge.
  "gg wp, brb in 5",
  "my mic is muted lol",
  "k see u at 9:30 pm",
  "that nerf was sooooo op 😂",
];
const outDir = path.join(cache, 'ab');
fs.mkdirSync(outDir, { recursive: true });
const report = [];
for (const [i, line] of LINES.entries()) {
  const ref = assemble(await phonemize(line, 'en-us'), line);
  const ours = assemble(sentenceChunks(line).chunks, line);
  const alias = i % 2 ? 'Bella' : 'Leo';
  wav(path.join(outDir, `${i + 1}-espeak.wav`), await speak(ref, line, alias));
  wav(path.join(outDir, `${i + 1}-ours.wav`), await speak(ours, line, alias));
  report.push(`${i + 1}. ${line}\n   espeak: ${ref}\n   ours:   ${ours}`);
}
fs.writeFileSync(path.join(outDir, 'lines.txt'), report.join('\n'));
console.log(report.join('\n'));
