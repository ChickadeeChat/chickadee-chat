// A/B: Kitten nano speaking the same lines from eSpeak's phonemes and from ours, one WAV per line per source.
import fs from 'node:fs';
import path from 'node:path';
import { cache, phonemize } from './tools.mjs';
import { kittenPhonemes } from './port.mjs';
import { KITTEN_TRIM, speak, writeWav } from './kitten.mjs';

// eSpeak's clauses with the text's punctuation put back (as Kitten's preserve_punctuation does), closed the same
// way as ours so the comparison is about pronunciation alone.
function espeakPhonemes(chunks, text) {
  const marks = text.replace(/(\d):(\d)/g, '$1$2').match(/[,.!?;:]+/g) ?? [];
  const joined = chunks.map((c, i) => `${c}${marks[i]?.[0] ?? ''}`).join(' ');
  return /[.!?]$/.test(joined) ? joined : `${joined.replace(/[,;:]$/, '')}.`;
}

const LINES = [
  "Anyone up for another round in ten minutes?",
  "I'm going to make some coffee, anyone want one?",
  "Hold on, my cat is walking across the keyboard.",
  "Is it just me or is the audio cutting out?",
  "Thanks for waiting, I had to restart my computer.",
  "The weather is terrible today, it has been raining since noon.",
  "I bought a new keyboard and it is so much better.",
  "Everything seems to be working fine now.",
  // Chat-specific: eSpeak has no good reading here (it says "face" for 😂), so ours is the one to judge.
  "gg wp, brb in 5",
  "my mic is muted lol",
  "k see u at 9:30 pm",
  "that nerf was sooooo op 😂",
  // Said by meaning: eSpeak reads every "read" as present and every "close" as the adjective.
  "I live nearby, and the stream is live now.",
  "I read it yesterday, can you read it too?",
  "That was so close, close the door please.",
];
const outDir = path.join(cache, 'ab');
fs.mkdirSync(outDir, { recursive: true });
const trimmed = (a) => a.subarray(0, Math.max(0, a.length - KITTEN_TRIM));
const report = [];
for (const [i, line] of LINES.entries()) {
  const ref = espeakPhonemes(await phonemize(line), line);
  const ours = kittenPhonemes(line);
  const alias = i % 2 ? 'Bella' : 'Leo';
  writeWav(path.join(outDir, `${i + 1}-espeak.wav`), trimmed(await speak(ref, line, alias)));
  writeWav(path.join(outDir, `${i + 1}-ours.wav`), trimmed(await speak(ours, line, alias)));
  report.push(`${i + 1}. ${line}\n   espeak: ${ref}\n   ours:   ${ours}`);
}
fs.writeFileSync(path.join(outDir, 'lines.txt'), report.join('\n'));
console.log(report.join('\n'));
