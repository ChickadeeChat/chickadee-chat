// The app's pronunciation pipeline (apps/desktop/src/main/speech/), bundled and fed the lab's data. Every lab
// script imports its pronunciation functions from here, so there is one implementation.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'rolldown';
import { readNpz } from './npz.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const cache = path.join(here, '.cache');
const bundle = path.join(cache, 'port.mjs');

await build({
  input: path.join(here, '../../apps/desktop/src/main/speech/pronouncer.ts'),
  output: { file: bundle, format: 'esm' },
  platform: 'node',
  logLevel: 'warn',
});
const { createPronouncer } = await import(pathToFileURL(bundle).href);

const text = (f) => fs.readFileSync(f, 'utf8');
// The pack's g2p_en.bin layout: every array flat, in order, with its shape and offset in floats.
let offset = 0;
const arrays = Object.entries(readNpz(path.join(cache, 'g2p_en.npz'))).map(([name, { shape, data }]) => {
  const entry = { name, shape, offset, data };
  offset += data.length;
  return entry;
});
const weights = new Float32Array(offset);
for (const { offset: at, data } of arrays) weights.set(data, at);

const p = createPronouncer({
  cmudict: text(path.join(cache, 'cmudict.dict')),
  weak: JSON.parse(text(path.join(here, 'data/weak.json'))),
  joins: text(path.join(here, 'data/joins.txt')),
  homographs: text(path.join(cache, 'homographs.en')),
  g2pEn: { weights, layout: arrays.map(({ name, shape, offset: o }) => ({ name, shape, offset: o })) },
});

export const CMU = p.cmu;
export const LEXICON = p.lexicon;
export const { wordToIpa, arpabetToIpa, alignVowels, sentenceChunks, kittenPhonemes, kittenChunks, normalize } = p;
