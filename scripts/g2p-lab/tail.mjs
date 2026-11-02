// Where speech ends in Kitten's untrimmed output, against its fixed 5000-sample trim: the loudness of each 25 ms
// frame over the last 0.5 s, so a cut-off final consonant shows as energy inside the trimmed span.
import { kittenPhonemes, sentenceChunks } from './port.mjs';
import { KITTEN_TRIM, SAMPLE_RATE, speak } from './kitten.mjs';

const LINES = ['gg wp, brb in 5', 'that nerf was sooooo op 😂', 'Everything seems to be working fine now.', 'my mic is muted lol', 'Can you hear me now?', 'I need to stop'];
const FRAME = SAMPLE_RATE / 40;

// --raw skips the closing sentence mark kittenPhonemes adds, to show the cut-off it prevents.
const raw = process.argv.includes('--raw');
for (const line of LINES) {
  const ph = raw ? sentenceChunks(line).chunks.join(', ') : kittenPhonemes(line);
  for (const alias of ['Leo', 'Bella']) {
    const a = await speak(ph, line, alias);
    const frames = [];
    for (let end = a.length; end > a.length - SAMPLE_RATE / 2 && end - FRAME > 0; end -= FRAME) {
      let s = 0;
      for (let i = end - FRAME; i < end; i++) s += a[i] * a[i];
      frames.unshift(Math.sqrt(s / FRAME));
    }
    const peak = Math.max(...frames);
    // dB below the tail's loudest frame; '|' marks where the 5000-sample trim starts.
    const cut = frames.length - Math.round(KITTEN_TRIM / FRAME);
    const bars = frames.map((r, i) => (i === cut ? '|' : '') + String(Math.round(20 * Math.log10(r / peak + 1e-9))).padStart(4)).join('');
    console.log(`${line.slice(0, 26).padEnd(26)} ${alias.padEnd(5)} ${(a.length / SAMPLE_RATE).toFixed(2)}s ${bars}`);
  }
}
