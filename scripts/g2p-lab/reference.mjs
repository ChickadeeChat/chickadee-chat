// eSpeak's en-us output for the word list and the chat lines, the scores' reference, cached in .cache/.
import fs from 'node:fs';
import path from 'node:path';
import { cache, here, phonemize } from './tools.mjs';

const words = fs.readFileSync(path.join(cache, 'words-10k.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
const lines = fs.readFileSync(path.join(here, 'data/chat.txt'), 'utf8').split(/\r?\n/).filter(Boolean);

const wordRef = {};
for (const w of words) wordRef[w] = (await phonemize(w)).join(' ');
fs.writeFileSync(path.join(cache, 'espeak-words.json'), JSON.stringify(wordRef));

const lineRef = {};
for (const l of lines) lineRef[l] = await phonemize(l);
fs.writeFileSync(path.join(cache, 'espeak-lines.json'), JSON.stringify(lineRef, null, 1));
console.log(Object.keys(wordRef).length, 'words,', Object.keys(lineRef).length, 'lines');
