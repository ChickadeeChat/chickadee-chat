// Scores sentenceToIpa against eSpeak on the chat lines, chunk by chunk (eSpeak splits at punctuation).
import fs from 'node:fs';
import path from 'node:path';
import { sentenceChunks } from './port.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const ref = JSON.parse(fs.readFileSync(path.join(here, '.cache/espeak-lines.json'), 'utf8'));
const verbose = process.argv.includes('-v');
const wordDiffs = new Map();

function lev(a, b) {
  a = Array.from(a); b = Array.from(b);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

let lines = 0, exactLines = 0, edits = 0, chars = 0, words = 0, exactWords = 0, oov = new Map();
for (const [line, want] of Object.entries(ref)) {
  lines++;
  const { chunks, missing } = sentenceChunks(line);
  for (const m of missing) oov.set(m, (oov.get(m) ?? 0) + 1);
  const ours = chunks.join(' | ');
  const theirs = want.join(' | ');
  if (ours === theirs) exactLines++;
  else if (verbose) console.log(`${line}\n  ours: ${ours}\n  ref:  ${theirs}`);
  edits += lev(ours, theirs);
  chars += Array.from(theirs).length;
  const ow = ours.split(/ \| | /), tw = theirs.split(/ \| | /);
  if (ow.length === tw.length) {
    ow.forEach((w, i) => {
      words++;
      if (w === tw[i]) exactWords++;
      else wordDiffs.set(`${w} -> ${tw[i]}`, (wordDiffs.get(`${w} -> ${tw[i]}`) ?? 0) + 1);
    });
  }
}
console.log(`lines exact ${exactLines}/${lines}; words exact ${exactWords}/${words} (lines with equal word counts); symbol error ${(100 * edits / chars).toFixed(1)}%`);
console.log('not in dictionary:', [...oov.keys()].join(' ') || 'none');
for (const [k, n] of [...wordDiffs].sort((a, b) => b[1] - a[1]).slice(0, Number(process.argv[2]) || 40)) console.log(String(n).padStart(3), k);
