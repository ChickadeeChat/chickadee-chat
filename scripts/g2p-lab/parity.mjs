// Dumps the pronunciation pipeline's output as JSON, for diffing one implementation against another:
//   node scripts/g2p-lab/parity.mjs <module> > out.json
// <module> exports CMU, LEXICON, normalize, wordToIpa, sentenceChunks, kittenPhonemes (port.mjs does).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const mod = await import(pathToFileURL(path.resolve(process.argv[2])).href);
const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
const lines = (f) => read(f).split(/\r?\n/).filter(Boolean);
// The inputs of the check and A/B scripts, taken from their own source so there is one list of each.
const literal = (f, name, pick) => Function(`return ${read(f).match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`))[1]}`)().map(pick);

const known = (w) => mod.CMU.has(w) || w in mod.LEXICON;
const normalizeInputs = literal('check-normalize.mjs', 'CASES', (c) => c[0]);
const homographInputs = literal('check-homographs.mjs', 'CASES', (c) => c[0]);
const abInputs = literal('ab.mjs', 'LINES', (l) => l);
const sentences = [...new Set([...lines('data/chat.txt'), ...normalizeInputs, ...homographInputs, ...abInputs])];

const out = { sentences: {}, normalize: {}, words: {} };
for (const s of sentences) out.sentences[s] = { phonemes: mod.kittenPhonemes(s), ...mod.sentenceChunks(s) };
for (const s of normalizeInputs) out.normalize[s] = mod.normalize(s, known);
for (const w of lines('.cache/words-10k.txt')) out.words[w] = [mod.wordToIpa(w), mod.wordToIpa(w, { isolated: false })];
process.stdout.write(JSON.stringify(out, null, 1));
