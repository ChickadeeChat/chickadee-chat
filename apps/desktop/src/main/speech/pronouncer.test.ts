import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPronouncer, MAX_CHUNK_CHARS } from './pronouncer';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const golden: Record<string, string> = JSON.parse(fixture('golden.json'));

// Tests need no real weights: a word outside the mini dictionary reads as "ah".
const p = createPronouncer(
  {
    cmudict: fixture('cmudict-mini.dict'),
    weak: JSON.parse(fixture('weak.json')),
    joins: fixture('joins.txt'),
    homographs: fixture('homographs-mini.en'),
    g2pEn: { weights: new Float32Array(0), layout: [] },
  },
  () => ['AH0'],
);

const known = (w: string) => p.cmu.has(w) || w in p.lexicon;
const show = (t: string) => p.normalize(t, known).map((c) => c.tokens.map((x) => x.word ?? `[${x.letters}]`).join(' ')).join(' | ');

describe('normalize', () => {
  const cases: [string, string][] = [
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
  it.each(cases)('%s', (input, want) => expect(show(input)).toBe(want));
});

describe('homographs', () => {
  const cases: [string, string][] = [
    ['I live in London', 'lˈɪv'],
    ['we are going live in five', 'lˈaɪv'],
    ['the live stream starts soon', 'lˈaɪv'],
    ['is the server live', 'lˈaɪv'],
    ['where do you live', 'lˈɪv'],
    ['cats have nine lives', 'lˈaɪvz'],
    ['she lives nearby', 'lˈɪvz'],
    ['I read it yesterday', 'ɹˈɛd'],
    ['I will read it later', 'ɹˈiːd'],
    ['have you read the patch notes', 'ɹˈɛd'],
    ['did you read it', 'ɹˈiːd'],
    ['I read every night', 'ɹˈiːd'],
    ['he read the whole thing', 'ɹˈɛd'],
    ['that was so close', 'klˈoʊs'],
    ['close the door please', 'klˈoʊz'],
    ['can you close it', 'klˈoʊz'],
    ['what is the use', 'jˈuːs'],
    ['I use that one', 'jˈuːz'],
    ['let me record it', 'ɹᵻkˈɔːɹd'],
    ['that is a new record', 'ɹˈɛkɚd'],
    ['take the lead', 'lˈiːd'],
    ['time to wind down', 'wˈaɪnd'],
    ['the wind is loud', 'wˈɪnd'],
    ['turn up the bass', 'bˈeɪs'],
    ['the present was nice', 'pɹˈɛzənt'],
    ['I will present it', 'pɹɪzˈɛnt'],
    ['we live here', 'lˈɪv'],
    ['had you read it before', 'ɹˈɛd'],
  ];
  it.each(cases)('%s', (line, want) => expect(p.sentenceChunks(line).chunks.join(' ')).toContain(want));
});

describe('kittenPhonemes', () => {
  it.each(Object.entries(golden))('%s', (line, want) => expect(p.kittenPhonemes(line)).toBe(want));
});

describe('kittenChunks', () => {
  it('closes every chunk with a sentence mark and measures the clause with that mark, as Kitten does', () => {
    const chunks = p.kittenChunks('is the server live, I read it; ty!');
    expect(chunks.map((c) => c.phonemes.slice(-1))).toEqual(['.', '.', '!']);
    expect(chunks.map((c) => c.length)).toEqual(['is the server live.'.length, 'I read it.'.length, 'thank you!'.length]);
  });

  it('splits a 1000-character line at word boundaries under the cap', () => {
    const words = Object.keys(golden).join(' ').replace(/[^A-Za-z' ]/g, '') + ' ';
    const line = words.repeat(Math.ceil(1000 / words.length)).slice(0, 1000).replace(/\S*$/, '').trim();
    expect(line.length).toBeGreaterThan(900);
    const chunks = p.kittenChunks(line);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.phonemes.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
      expect(c.phonemes.endsWith('.')).toBe(true);
    }
    expect(chunks.map((c) => c.phonemes.slice(0, -1)).join(' ')).toBe(p.sentenceChunks(line).chunks.join(' '));
  });

  it('returns nothing for empty and emoji-only text', () => {
    expect(p.kittenChunks('')).toEqual([]);
    expect(p.kittenChunks('😂😂')).toEqual([]);
  });
});
