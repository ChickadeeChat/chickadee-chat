// Derives data/weak.json (each common word's stress class in running speech, and its reduced form where ours
// differs) and data/joins.txt (word pairs eSpeak runs together), from eSpeak in a neutral carrier phrase.
import fs from 'node:fs';
import path from 'node:path';
import { cache, here, phonemize } from './tools.mjs';
import { CMU, arpabetToIpa } from './port.mjs';

// Frequent tokens that are abbreviations or foreign words, not English function words.
const SKIP = new Set(['re', 'de', 'la', 'san', 'st', 'los', 'el']);
const strip = (out) => out.replace(/^bˈɪɡ\s*/, '').replace(/\s*d[ˈˌ]?(ɑː|ɔ)ɡ$/, '');
// A lone lowercase "i" reads as the letter, so the pronoun goes in capitalized.
const say = (w) => (w === 'i' ? 'I' : w);

const top = fs.readFileSync(path.join(cache, 'words-10k.txt'), 'utf8').split(/\r?\n/).filter(Boolean).slice(0, 1500);
const chat = fs.readFileSync(path.join(here, 'data/chat.txt'), 'utf8').toLowerCase().match(/[a-z']+/g);
const extra = `i i'm i'll i've i'd you're you'll you've we're we'll we've they're they'll it's that's there's what's he's
  she's isn't aren't wasn't weren't don't doesn't didn't can't couldn't won't wouldn't shouldn't haven't hasn't let's me him
  her us them my your his its our their mine yours am be been being do does did has had have having shall will would could
  should might must may`.split(/\s+/);
const words = [...new Set([...top, ...chat, ...extra])].filter((w) => CMU.has(w) && !SKIP.has(w));

const weak = {};
for (const w of words) {
  const form = strip((await phonemize(`big ${say(w)} dog`)).join(' '));
  if (/\s/.test(form) || form.includes('ˈ')) continue;
  const cls = form.includes('ˌ') ? 's' : 'u';
  const ours = arpabetToIpa(CMU.get(w), w).replace(/[ˈˌ]/g, '');
  weak[w] = form.replace(/[ˈˌ]/g, '') === ours ? cls : [cls, form];
}
fs.writeFileSync(path.join(here, 'data/weak.json'), JSON.stringify(weak));

const seconds = ['the', 'a', 'an', 'be', 'it', 'me', 'you', 'him', 'her', 'us', 'them', 'my', 'your', 'this', 'that'];
const joins = [];
for (const a of Object.keys(weak))
  for (const b of seconds) {
    const out = strip((await phonemize(`big ${say(a)} ${b} dog`)).join(' '));
    if (!/\s/.test(out)) joins.push(`${a} ${b}=${out}`);
  }
fs.writeFileSync(path.join(here, 'data/joins.txt'), joins.join('\n') + '\n');
console.log(Object.keys(weak).length, 'weak words,', joins.length, 'joined pairs');
