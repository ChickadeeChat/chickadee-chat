// Expected readings for chat-specific input, where eSpeak is no reference (it reads 😂 as "face" and spells URLs).
import { CMU, LEXICON, sentenceChunks } from './g2p.mjs';
import { normalize } from './normalize.mjs';

const known = (w) => CMU.has(w) || w in LEXICON;
const show = (t) => normalize(t, known).map((c) => c.tokens.map((x) => x.word ?? `[${x.letters}]`).join(' ')).join(' | ');

const CASES = [
  ['gg wp', '[gg] [wp]'],
  ['brb, grabbing food', '[brb] | grabbing food'],
  ['idk tbh', '[idk] [tbh]'],
  ['ty so much!!', 'thank you so much'],
  ['k see u at 9:30 pm', 'okay see you at nine thirty [pm]'],
  ['at 10am', 'at ten [am]'],
  ['that was goooood', 'that was good'],
  ['meet at 9:00', "meet at nine o'clock"],
  ['it costs $3.50', 'it costs three dollars and fifty cents'],
  ['only €1', 'only one euro'],
  ['we won 3-2', 'we won three to two'],
  ['50% off', 'fifty percent off'],
  ['the 1st and 22nd', 'the first and twenty second'],
  ['back in 2026', 'back in twenty twenty six'],
  ['2005 was fun', 'two thousand five was fun'],
  ['1,000,000 views', 'one million views'],
  ['pi is 3.14', 'pi is three point one four'],
  ['we are #1', 'we are number one'],
  ['sooooo good', 'so good'],
  ['cooool', 'cool'],
  ['yesss', 'yes'],
  ['check https://example.com/x now', 'check link now'],
  ['nice 😂😂', 'nice'],
  ['love it ❤️ :) xD', 'love it'],
  ['@alex you there?', 'alex you there'],
  ['the RSS feed', 'the [rss] feed'],
  ['my mic is LOUD', 'my mic is loud'],
  ['hmm ok', 'hmm okay'],
  ['rock & roll', 'rock and roll'],
];

let fail = 0;
for (const [input, want] of CASES) {
  const got = show(input);
  if (got !== want) {
    fail++;
    console.log(`FAIL ${JSON.stringify(input)}\n  got:  ${got}\n  want: ${want}`);
  }
}
console.log(`${CASES.length - fail}/${CASES.length} pass`);
for (const t of ['gg wp, brb', 'my mic is muted lol', 'k see u at 9:30 pm', 'that nerf was op']) console.log(t.padEnd(24), sentenceChunks(t).chunks.join(' | '));
