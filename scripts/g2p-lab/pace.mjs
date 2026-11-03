// Paces Kitten voices: words per minute at several speeds over chat lines chunked as the app chunks them, and
// the speed that reaches a target pace (interpolated: pace is not linear in speed). A voice is an alias or a
// blend of style tables, "Bella+Luna" (equal parts) or "Bella*0.7+Luna*0.3".
//   node scripts/g2p-lab/pace.mjs [--target 165] [--lines 20] [--samples] Leo Bella Bella+Luna ...
import fs from 'node:fs';
import path from 'node:path';
import { cache, here, loadOrt } from './tools.mjs';
import { kittenChunks } from './port.mjs';
import { KITTEN_TRIM, MODEL_PATH, SAMPLE_RATE, VOICE_ALIASES, kittenInputs, runKitten, writeWav } from './kitten.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : Number(args.splice(i, 2)[1]);
};
const target = opt('target', 165);
const lineCount = opt('lines', 20);
const samples = args.includes('--samples') ? (args.splice(args.indexOf('--samples'), 1), true) : false;
const voices = args.length ? args : VOICE_ALIASES;
const SPEEDS = [0.9, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6];
const SAMPLE_LINE = 'Anyone up for another round in ten minutes? I will set up the lobby.';

const ort = await loadOrt();
const session = await ort.InferenceSession.create(MODEL_PATH, { intraOpNumThreads: 1, interOpNumThreads: 1 });
const lines = fs.readFileSync(path.join(here, 'data/chat.txt'), 'utf8').split(/\r?\n/).filter(Boolean).slice(0, lineCount);

/** "A*0.7+B*0.3" -> [[alias, weight]], weights normalized to 1. */
function parts(spec) {
  const list = spec.split('+').map((p) => {
    const [alias, w] = p.split('*');
    return [alias, w === undefined ? 1 : Number(w)];
  });
  const sum = list.reduce((s, [, w]) => s + w, 0);
  return list.map(([alias, w]) => [alias, w / sum]);
}

/** Model inputs for one chunk in a (possibly blended) voice at `speed`. */
function inputs(spec, chunk, speed) {
  const mixed = parts(spec).map(([alias, w]) => [kittenInputs(chunk.phonemes, 'x'.repeat(chunk.length), alias), w]);
  const style = new Float32Array(mixed[0][0].style.length);
  for (const [inp, w] of mixed) inp.style.forEach((v, i) => (style[i] += w * v));
  return { ...mixed[0][0], style, speed };
}

async function speakLine(spec, text, speed) {
  const out = [];
  for (const chunk of kittenChunks(text)) {
    const a = await runKitten(ort, session, inputs(spec, chunk, speed));
    out.push(a.subarray(0, Math.max(0, a.length - KITTEN_TRIM)));
  }
  return out;
}

const words = lines.reduce((n, l) => n + l.split(/\s+/).filter(Boolean).length, 0);
const result = {};
for (const spec of voices) {
  const curve = [];
  for (const speed of SPEEDS) {
    let samplesN = 0;
    for (const line of lines) for (const a of await speakLine(spec, line, speed)) samplesN += a.length;
    curve.push([speed, (words / (samplesN / SAMPLE_RATE)) * 60]);
  }
  // Linear between the measured points that bracket the target; clamped to the measured range.
  let speed = curve.at(-1)[0];
  if (target <= curve[0][1]) speed = curve[0][0];
  else
    for (let i = 1; i < curve.length; i++)
      if (target <= curve[i][1]) {
        const [s0, w0] = curve[i - 1], [s1, w1] = curve[i];
        speed = s0 + ((target - w0) / (w1 - w0)) * (s1 - s0);
        break;
      }
  speed = Math.round(speed * 100) / 100;
  result[spec] = { speed, wpm: Object.fromEntries(curve.map(([s, w]) => [s, Math.round(w)])) };
  console.log(`${spec.padEnd(18)} speed ${speed.toFixed(2)} for ${target} wpm   ${curve.map(([s, w]) => `${s}:${Math.round(w)}`).join('  ')}`);
  if (samples) {
    const chunks = await speakLine(spec, SAMPLE_LINE, speed);
    const pcm = new Float32Array(chunks.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of chunks) (pcm.set(a, o), (o += a.length));
    fs.mkdirSync(path.join(cache, 'pace'), { recursive: true });
    writeWav(path.join(cache, 'pace', `${spec.replace(/[*]/g, 'x')}-${speed.toFixed(2)}.wav`), pcm);
  }
}
fs.mkdirSync(cache, { recursive: true });
fs.writeFileSync(path.join(cache, 'pace.json'), JSON.stringify({ target, lines: lineCount, result }, null, 1));
