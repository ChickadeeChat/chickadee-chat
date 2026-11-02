// Scores the pronouncer against eSpeak on the 10k word list (isolation forms), weighted by frequency rank.
import fs from 'node:fs';
import path from 'node:path';
import { CMU, wordToIpa } from './port.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const ref = JSON.parse(fs.readFileSync(path.join(here, '.cache/espeak-words.json'), 'utf8'));
const words = Object.keys(ref);
const show = Number(process.argv[2] ?? 25);

function lev(a, b) {
  a = Array.from(a); b = Array.from(b);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

// The differing middle of two strings, after their common prefix and suffix.
function core(a, b) {
  a = Array.from(a); b = Array.from(b);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return `${a.slice(s, a.length - e).join('') || '∅'} -> ${b.slice(s, b.length - e).join('') || '∅'}`;
}

let oovHit = 0, oovEdits = 0, oovChars = 0;
const oovShow = [];
let n = 0, hit = 0, oov = 0, wHit = 0, wAll = 0, wOov = 0, edits = 0, chars = 0;
const patterns = new Map();
const examples = new Map();
words.forEach((w, rank) => {
  const weight = 1 / (rank + 1);
  wAll += weight;
  const ours = wordToIpa(w);
  if (!CMU.has(w)) {
    oov++;
    wOov += weight;
    if (ours === ref[w]) oovHit++;
    oovEdits += lev(ours, ref[w]);
    oovChars += Array.from(ref[w]).length;
    if (oovShow.length < 25) oovShow.push(`${w}:${ours}|${ref[w]}`);
    return;
  }
  n++;
  const want = ref[w];
  if (ours === want) { hit++; wHit += weight; }
  else {
    const k = core(ours, want);
    patterns.set(k, (patterns.get(k) ?? 0) + weight);
    if (!examples.has(k)) examples.set(k, []);
    if (examples.get(k).length < 3) examples.get(k).push(`${w}:${ours}|${want}`);
  }
  edits += lev(ours, want);
  chars += Array.from(want).length;
});

console.log(`in CMU: ${n}/${words.length}  OOV: ${oov} (${(100 * wOov / wAll).toFixed(1)}% of weighted tokens): g2p_en exact ${(100 * oovHit / oov).toFixed(1)}%, symbol error ${(100 * oovEdits / oovChars).toFixed(1)}%`);
if (process.argv.includes('--oov')) console.log(oovShow.join('  '));
console.log(`exact: ${(100 * hit / n).toFixed(1)}% of words, ${(100 * wHit / (wAll - wOov)).toFixed(1)}% frequency-weighted; symbol error ${(100 * edits / chars).toFixed(1)}%`);
for (const [k, v] of [...patterns].sort((a, b) => b[1] - a[1]).slice(0, show))
  console.log(`${v.toFixed(3).padStart(6)}  ${k.padEnd(18)} ${examples.get(k).join('  ')}`);
