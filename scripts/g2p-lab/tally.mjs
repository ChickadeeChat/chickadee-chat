// For words whose vowel counts line up, tally (CMU vowel+stress, spelling group, next letter) -> eSpeak vowel.
import fs from 'node:fs';
import path from 'node:path';
import { CMU, alignVowels } from './port.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const ref = JSON.parse(fs.readFileSync(path.join(here, '.cache/espeak-words.json'), 'utf8'));
const want = new RegExp(process.argv[2] ?? '^(AH|IH|IY|ER|UW|EH)0$');
const min = Number(process.argv[3] ?? 8);
const V = /(aɪ|aʊ|eɪ|oʊ|ɔɪ|oː|ɔː|ɑː|iː|uː|ɜː|ɚ|ɐ|ə|ᵻ|ɪ|ɛ|æ|ʌ|ʊ|ɔ|ɑ|i|u|o|e|a|n̩)/g;
const espVowels = (s) => s.replace(/[ˈˌ]/g, '').match(V) ?? [];

const tally = new Map();
let aligned = 0, total = 0;
for (const [w, r] of Object.entries(ref)) {
  const p = CMU.get(w);
  if (!p) continue;
  total++;
  const groups = alignVowels(w, p);
  const ev = espVowels(r);
  const vp = p.filter((x) => /\d$/.test(x));
  if (!groups || ev.length !== vp.length) continue;
  aligned++;
  vp.forEach((ph, i) => {
    if (!want.test(ph)) return;
    const g = groups[i];
    const nextLetter = w[g.end] ?? '#';
    const key = `${ph} '${g.text}'${g.start === 0 ? '^' : ''} +${nextLetter}`;
    const m = (tally.get(key) ?? new Map());
    m.set(ev[i], (m.get(ev[i]) ?? 0) + 1);
    tally.set(key, m);
  });
}
console.log(`aligned ${aligned}/${total}`);
const rows = [...tally].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1]), [...m.values()].reduce((a, b) => a + b, 0)]);
for (const [k, dist, n] of rows.sort((a, b) => b[2] - a[2]).filter((r) => r[2] >= min))
  console.log(String(n).padStart(4), k.padEnd(22), dist.map(([v, c]) => `${v}:${c}`).join(' '));
