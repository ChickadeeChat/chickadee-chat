// Kitten nano inference as Kitten's own ONNX wrapper does it: phonemes -> symbol ids -> 24 kHz float samples.
import fs from 'node:fs';
import path from 'node:path';
import { kittenDir, loadOrt } from './tools.mjs';
import { readNpz } from './npz.mjs';

const ort = await loadOrt();
const model = path.join(kittenDir, 'nano-0.8-fp32');
const cfg = JSON.parse(fs.readFileSync(path.join(model, 'config.json'), 'utf8'));
const voices = readNpz(path.join(model, 'voices.npz'));
const session = await ort.InferenceSession.create(path.join(model, 'model.onnx'), { intraOpNumThreads: 1, interOpNumThreads: 1 });

// The symbol table, read from Kitten's source so the ids match exactly (later duplicates win, as in its dict).
const src = fs.readFileSync(path.join(kittenDir, 'onnx_model.py'), 'utf8');
const lit = (name) => src.match(new RegExp(`${name} = (["'])(.*?)\\1\\n`))[2];
const symbols = [lit('_pad'), ...Array.from(lit('_punctuation')), ...Array.from(lit('_letters')), ...Array.from(lit('_letters_ipa'))];
const index = new Map();
symbols.forEach((s, i) => index.set(s, i));

export const SAMPLE_RATE = 24000;
/** Kitten's wrapper drops this many samples off every clip's end. */
export const KITTEN_TRIM = 5000;

/** Untrimmed samples for `phonemes`; `text` picks the voice's style row, as Kitten does by text length. */
export async function speak(phonemes, text, alias) {
  const voice = cfg.voice_aliases[alias];
  const parts = phonemes.match(/[\p{L}\p{N}\p{M}_ː]+|[^\p{L}\p{N}\p{M}_\sː]/gu) ?? [];
  // Start pad, the symbols, then Kitten's end marker (id 10, "…") and a pad.
  const ids = [0, ...Array.from(parts.join(' ')).filter((c) => index.has(c)).map((c) => index.get(c)), 10, 0];
  const v = voices[voice], dim = v.shape[1], ref = Math.min(text.length, v.shape[0] - 1);
  const out = await session.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    style: new ort.Tensor('float32', v.data.slice(ref * dim, ref * dim + dim), [1, dim]),
    speed: new ort.Tensor('float32', Float32Array.from([cfg.speed_priors[voice] ?? 1]), [1]),
  });
  return out[session.outputNames[0]].data;
}

export function writeWav(file, a) {
  const b = Buffer.alloc(44 + a.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + a.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SAMPLE_RATE, 24); b.writeUInt32LE(SAMPLE_RATE * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(a.length * 2, 40);
  a.forEach((s, i) => b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 2));
  fs.writeFileSync(file, b);
}
