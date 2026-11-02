// Writes the pronouncer's test fixtures into apps/desktop/src/main/speech/fixtures/: the CMUdict and homograph
// rows its test sentences need, the lab's weak words and joins, and golden phonemes copied from .cache/parity-before.json
// (run parity.mjs on the old implementation first). Re-run after changing the sentence lists below.
import fs from 'node:fs';
import path from 'node:path';
import { CMU, LEXICON } from './port.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const cache = path.join(here, '.cache');
const out = path.join(here, '../../apps/desktop/src/main/speech/fixtures');
const read = (f) => fs.readFileSync(f, 'utf8');
const literal = (f, name) => Function(`return ${read(path.join(here, f)).match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`))[1]}`)();

const parity = JSON.parse(read(path.join(cache, 'parity-before.json'))).sentences;
const abLines = literal('ab.mjs', 'LINES');
const chatLines = read(path.join(here, 'data/chat.txt')).split(/\r?\n/).filter(Boolean);
// Lines no OOV word touches, so the tests' stub predictor changes nothing.
const clean = (l) => parity[l] && parity[l].missing.length === 0;
const golden = Object.fromEntries(
  [...chatLines.filter(clean).slice(0, 12), ...abLines.filter(clean)].map((l) => [l, parity[l].phonemes]),
);

const inputs = [
  ...Object.keys(golden),
  ...literal('check-normalize.mjs', 'CASES').map((c) => c[0]),
  ...literal('check-homographs.mjs', 'CASES').map((c) => c[0]),
];
const words = new Set();
for (const w of inputs.join(' ').toLowerCase().match(/[a-z][a-z']*/g)) {
  words.add(w);
  words.add(w.replace(/(.)\1{2,}/g, '$1'));
  words.add(w.replace(/(.)\1{2,}/g, '$1$1'));
}
// What the expansions say: "ty" -> thank you, "9:30 pm" -> nine thirty, numbers, money.
for (const w of `thank you thanks so much please your okay people right now never mind because though what are doing do not
  care know let me just kidding shaking my head got to zero one two three four five six seven eight nine ten eleven twelve
  thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred
  thousand million billion first second third fourth fifth sixth seventh eighth ninth tenth twelfth dollar dollars cent cents
  euro pound point percent number to oh clock link and plus`.split(/\s+/)) words.add(w);

const header = read(path.join(cache, 'cmudict.LICENSE'))
  .split('\n')
  .map((l) => `;;; ${l}`.trimEnd())
  .join('\n');
const dict = read(path.join(cache, 'cmudict.dict')).split('\n');
const rows = dict.filter((l) => {
  const head = l.split(' ')[0];
  return words.has(head) && !head.includes('(');
});
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'cmudict-mini.dict'), `;;; A subset of CMUdict (cmudict.dict), the entries the pronouncer tests need.\n${header}\n${rows.join('\n')}\n`);

const hom = read(path.join(cache, 'homographs.en')).split(/\r?\n/);
const homRows = hom.filter((l) => l && !l.startsWith('#') && words.has(l.split('|')[0].toLowerCase()));
fs.writeFileSync(
  path.join(out, 'homographs-mini.en'),
  `# A subset of g2p_en's homographs.en (Apache-2.0, Kyubyong Park), the rows the pronouncer tests need.\n${homRows.join('\n')}\n`,
);

fs.copyFileSync(path.join(here, 'data/weak.json'), path.join(out, 'weak.json'));
fs.copyFileSync(path.join(here, 'data/joins.txt'), path.join(out, 'joins.txt'));
fs.writeFileSync(path.join(out, 'golden.json'), `${JSON.stringify(golden, null, 2)}\n`);

const missing = [...words].filter((w) => !CMU.has(w) && !(w in LEXICON) && !rows.some((r) => r.startsWith(`${w} `)));
console.log(`${rows.length} dict rows, ${homRows.length} homograph rows, ${Object.keys(golden).length} golden lines`);
console.log('words the dictionary lacks:', missing.join(' ') || 'none');
