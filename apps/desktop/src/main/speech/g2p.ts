// English text -> eSpeak-NG-style en-us IPA, from CMUdict (BSD-2) plus rules. No GPL code or data.
import { normalize, type Clause } from './normalize';

/** word -> first CMUdict pronunciation, as ARPAbet tokens. */
export function parseCmudict(text: string): Map<string, string[]> {
  const cmu = new Map<string, string[]>();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith(';;;')) continue;
    const body = line.split(' #')[0];
    const [head, ...phones] = body.trim().split(' ');
    if (head.includes('(')) continue;
    cmu.set(head, phones);
  }
  return cmu;
}

const VOWEL = /^(AA|AE|AH|AO|AW|AY|EH|ER|EY|IH|IY|OW|OY|UH|UW)([012])$/;

const CONS: Record<string, string> = {
  B: 'b', CH: 'tʃ', D: 'd', DH: 'ð', F: 'f', G: 'ɡ', HH: 'h', JH: 'dʒ', K: 'k', L: 'l', M: 'm', N: 'n',
  NG: 'ŋ', P: 'p', R: 'ɹ', S: 's', SH: 'ʃ', T: 't', TH: 'θ', V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'ʒ',
};

/** [stressed, unstressed] */
const VOW: Record<string, [string, string]> = {
  AA: ['ɑː', 'ɑ'], AE: ['æ', 'æ'], AH: ['ʌ', 'ə'], AO: ['ɔː', 'ɔ'], AW: ['aʊ', 'aʊ'], AY: ['aɪ', 'aɪ'],
  EH: ['ɛ', 'ɛ'], ER: ['ɜː', 'ɚ'], EY: ['eɪ', 'eɪ'], IH: ['ɪ', 'ɪ'], IY: ['iː', 'i'], OW: ['oʊ', 'oʊ'],
  OY: ['ɔɪ', 'ɔɪ'], UH: ['ʊ', 'ʊ'], UW: ['uː', 'u'],
};

interface Phone {
  v?: string;
  s?: number;
  c?: string;
}

interface Group {
  text: string;
  start: number;
  end: number;
}

function parse(phones: string[]): Phone[] {
  return phones.map((p) => {
    const m = p.match(VOWEL);
    return m ? { v: m[1], s: Number(m[2]) } : { c: p };
  });
}

/** Unstressed vowel quality from its spelling, the way eSpeak picks it; null keeps the default. */
function unstressedBySpelling(v: string, g: Group | undefined | null, word: string, prev: string | undefined): string | null {
  if (!g) return null;
  const t = g.text, next = word[g.end] ?? '#', after = word.slice(g.end);
  const initial = g.start === 0;
  if (v === 'AH') {
    if (t === 'a' && initial) return 'ɐ';
    if (t === 'a' && /^ge?s?$/.test(after)) return 'ɪ';
    if ((t === 'i' || t === 'y') && next !== 'o') return 'ɪ';
    if (t === 'e' && /^(s|d)$/.test(after)) return 'ᵻ';
    if (t === 'e' && (next === 't' || next === 'c')) return next === 't' ? 'ɪ' : 'ᵻ';
    if (t === 'u' && next === 'l' && prev === 'Y') return 'ʊ';
    return null;
  }
  if (v === 'IH') {
    if (t === 'e' && initial && next === 'x') return 'ɛ';
    if (t === 'e' && !(next === 't' || next === 'v' || next === 'n')) return 'ᵻ';
    return null;
  }
  if (v === 'IY' && t === 'e' && g.start <= 2 && /^(re|de|be|pre)/.test(word)) return 'ᵻ';
  return null;
}

/** The "or" vowel by spelling: eSpeak splits the horse/hoarse sets; '' leaves the default. */
function rVowel(word: string, g: Group): string {
  const t = word.slice(g.start, g.end + 1);
  if (/^(our)$/.test(t) && /(^|[yt])our/.test(word)) return 'ʊ';
  if (/^(oor|oar|our)$/.test(t)) return 'oː';
  if (/^or$/.test(t) && (/^or[aeiouy]/.test(word.slice(g.start)) || /port/.test(word))) return 'oː';
  if (/^ore$/.test(word.slice(g.start, g.end + 2)) && g.end + 2 >= word.length - 1) return 'oː';
  return '';
}

/** ARPAbet tokens -> IPA, eSpeak conventions: stress mark directly before the vowel. */
export function arpabetToIpa(phones: string[], word = '', { isolated = false } = {}): string {
  const ph = parse(phones);
  const w = word.toLowerCase();
  const groups = w ? alignVowels(w, phones) : null;
  let vi = -1;
  let seenPrimary = false;
  let out = '';
  for (let i = 0; i < ph.length; i++) {
    const p = ph[i];
    const prev = ph[i - 1];
    const next = ph[i + 1];
    if (p.c) {
      // Flap: t after a vowel or r, before an unstressed vowel; not -tten/-tton (glottal) or -nt. CMUdict writes
      // some flaps as D ("thirty"), which eSpeak, reading the t, flaps too.
      const spelledT = p.c === 'D' && w.includes('t') && !w.includes('d');
      const nextUnstressed = next?.v && (next.s === 0 || (next.s === 2 && seenPrimary));
      if ((p.c === 'T' || spelledT) && prev && (prev.v || prev.c === 'R') && nextUnstressed) {
        if (next.v === 'AH' && ph[i + 2]?.c === 'N' && i + 3 === ph.length) {
          out += 'ʔn̩';
          i += 2;
          continue;
        }
        out += 'ɾ';
        continue;
      }
      out += CONS[p.c];
      continue;
    }
    vi++;
    const g = groups?.[vi];
    // eSpeak keeps secondary stress before the primary and drops most after it, except a non-final eɪ/aɪ
    // (operating, advertising), a final ɪ (everything, -ship) and any-/every- compounds.
    let stress = p.s!;
    const lastVowel = !ph.slice(i + 1).some((x) => x.v);
    const keepSecondary =
      ((p.v === 'EY' || p.v === 'AY') && !lastVowel) || (p.v === 'IH' && lastVowel) || /^(any|every)/.test(w);
    const demoted = stress === 2 && seenPrimary && !keepSecondary;
    if (demoted) stress = 0;
    if (p.s === 1) seenPrimary = true;
    const mark = stress === 1 ? 'ˈ' : stress === 2 ? 'ˌ' : '';
    let v = VOW[p.v!][stress === 0 ? 1 : 0];
    if (stress === 0) {
      const bySpelling = unstressedBySpelling(p.v!, g, w, prev?.c);
      if (bySpelling) v = bySpelling;
      if (p.v === 'AA') v = 'ɑː';
      if (p.v === 'UW' && i === ph.length - 1) v = 'uː';
      // A demoted secondary keeps its full vowel: "someone" is sˈʌmwʌn, not sˈʌmwən.
      if (demoted && p.v === 'AH') v = 'ʌ';
      // Unstressed i outside the last syllable is ɪ (anyone, radio), except right before ə (media).
      if (p.v === 'IY' && !lastVowel && !(next?.v === 'AH' && next.s === 0)) v = 'ɪ';
    }
    if (next?.c === 'R') {
      if (p.v === 'AO' || p.v === 'OW') v = (g && rVowel(w, g)) || 'ɔː';
      else if (p.v === 'AA') v = g?.text === 'a' && /w|qu/.test(w.slice(Math.max(0, g.start - 2), g.start)) ? 'ɔː' : 'ɑː';
      else if (p.v === 'IY') v = 'ɪ';
      else if (p.v === 'UH') v = 'ʊ';
    } else if ((p.v === 'AA' || p.v === 'AO') && stress !== 0 && g) {
      const before = w.slice(Math.max(0, g.start - 2), g.start);
      const after = w.slice(g.end, g.end + 2);
      if ((g.text === 'a' && /(w|qu)$/.test(before) && /^[nl]/.test(after)) || (g.text === 'o' && /^(n$|nt|nd|ns|ss|st|f|ng)/.test(w.slice(g.end)))) v = 'ɔ';
    }
    out += mark + v;
    if (p.v === 'ER' && next?.v) out += 'ɹ';
  }
  // A word said alone always carries a stress, even a function word.
  if (isolated && !out.includes('ˈ')) out = out.replace(/(ɑː|ɔː|ɜː|iː|uː|oʊ|eɪ|aɪ|aʊ|ɔɪ|ɐ|ə|ᵻ|ɪ|ɛ|æ|ʌ|ʊ|ɔ|ɚ|i|u)/, 'ˈ$1').replace('ˌˈ', 'ˈ');
  return out;
}

/**
 * Which letters spell each vowel phone: vowel-letter runs matched 1:1 to the vowel phones, after dropping a
 * silent final e (or the e of a silent -es/-ed). Null when the counts still differ.
 */
export function alignVowels(word: string, phones: string[]): Group[] | null {
  const w = word.toLowerCase();
  const groups: Group[] = [];
  for (const m of w.matchAll(/[aeiouy]+/g)) {
    // A leading y before a vowel is a consonant ("you", "year").
    if (m.index === 0 && m[0][0] === 'y' && m[0].length > 1) groups.push({ text: m[0].slice(1), start: 1, end: m[0].length });
    else if (!(m.index === 0 && m[0] === 'y')) groups.push({ text: m[0], start: m.index!, end: m.index! + m[0].length });
  }
  const n = phones.filter((p) => /\d$/.test(p)).length;
  if (groups.length === n + 1) {
    const last = groups[groups.length - 1];
    if (last.text === 'e' && /^(|s|d)$/.test(w.slice(last.end))) groups.pop();
  }
  return groups.length === n ? groups : null;
}

/** Chat words CMUdict lacks or gets wrong for chat ("mic" is listed only as the name Mick). */
export const LEXICON: Record<string, string> = {
  mic: 'M AY1 K', mics: 'M AY1 K S', lol: 'L AA1 L', lmao: 'L AH0 M AW1', nerf: 'N ER1 F', nerfed: 'N ER1 F T',
  noob: 'N UW1 B', noobs: 'N UW1 B Z', op: 'AA1 P', meta: 'M EH1 T AH0', lobby: 'L AA1 B IY0',
};

export type WeakClass = 'u' | 's';
export type WeakWords = Record<string, WeakClass | [WeakClass, string]>;

const VOWEL_START = /^[ˈˌ]?(ɑː|ɔː|ɜː|iː|uː|oʊ|eɪ|aɪ|aʊ|ɔɪ|ɐ|ə|ᵻ|ɪ|ɛ|æ|ʌ|ʊ|ɔ|ɚ|i|u|o)/;

/** Letter names, each vowel marked secondary; the last letter of a spelling takes the primary. */
const LETTERS: Record<string, string> = {
  a: 'ˌeɪ', b: 'bˌiː', c: 'sˌiː', d: 'dˌiː', e: 'ˌiː', f: 'ˌɛf', g: 'dʒˌiː', h: 'ˌeɪtʃ', i: 'ˌaɪ', j: 'dʒˌeɪ',
  k: 'kˌeɪ', l: 'ˌɛl', m: 'ˌɛm', n: 'ˌɛn', o: 'ˌoʊ', p: 'pˌiː', q: 'kjˌuː', r: 'ˌɑːɹ', s: 'ˌɛs', t: 'tˌiː',
  u: 'jˌuː', v: 'vˌiː', w: 'dˌʌbəljˌuː', x: 'ˌɛks', y: 'wˌaɪ', z: 'zˌiː',
};

/** "afk" -> ˌeɪˌɛfkˈeɪ, run together as eSpeak says an initialism. */
function spell(letters: string) {
  const parts = [...letters].filter((c) => LETTERS[c]).map((c) => LETTERS[c]);
  if (parts.length) parts[parts.length - 1] = parts[parts.length - 1].replace('ˌ', 'ˈ');
  return parts.join('');
}

export interface G2pDeps {
  cmu: Map<string, string[]>;
  weak: WeakWords;
  /** "a b=joined" lines: word pairs spoken as one. */
  joins: string;
  homograph: (words: string[], i: number, line: string) => string[] | null;
  predict: (letters: string) => string[];
}

export interface Pronounced {
  clauses: Clause[];
  /** One IPA string per clause. */
  chunks: string[];
  /** The words no dictionary had. */
  missing: string[];
}

export function createG2p({ cmu, weak, joins, homograph, predict }: G2pDeps) {
  const JOINS = new Map(
    joins.split(/\r?\n/).filter(Boolean).map((l) => l.split('=') as [string, string]),
  );

  /** The lexicon's, CMUdict's or g2p_en's pronunciation; null only for a word with no letters. */
  function wordToIpa(word: string, opts = { isolated: true }): string | null {
    const w = word.toLowerCase();
    const letters = w.replace(/[^a-z]/g, '');
    if (!letters) return null;
    const phones = LEXICON[w]?.split(' ') ?? cmu.get(w) ?? predict(letters);
    return arpabetToIpa(phones, cmu.has(w) || LEXICON[w] ? w : letters, opts);
  }

  /** One word in running speech: its weak form and stress class, if it has one. */
  function runningWord(w: string, next: string | undefined) {
    const entry = weak[w];
    let ipa = Array.isArray(entry) ? entry[1] : wordToIpa(w, { isolated: false });
    if (ipa === null) return null;
    const cls = Array.isArray(entry) ? entry[0] : entry;
    if (cls === 'u') ipa = ipa.replace(/[ˈˌ]/g, '');
    else if (cls === 's') ipa = ipa.replace(/ˈ/g, 'ˌ');
    const nextVowel = next !== undefined && VOWEL_START.test(next);
    if (w === 'the' && nextVowel) ipa = 'ðɪ';
    if (w === 'to' && nextVowel) ipa = 'tʊ';
    return ipa;
  }

  const known = (w: string) => cmu.has(w) || w in LEXICON;

  /**
   * Chat text in eSpeak's style, one IPA string per clause (`chunks`, as eSpeak returns them) with the
   * clauses they came from, plus the words no dictionary had (`missing`).
   */
  function pronounce(text: string): Pronounced {
    const missing: string[] = [];
    const clauses = normalize(text, known);
    const chunks = clauses.map(({ tokens }) => {
      const words = tokens.map((t) => t.word!);
      const plain = tokens.map((t) => (t.word ? wordToIpa(t.word, { isolated: false }) : spell(t.letters!)));
      const out: string[] = [];
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i].letters) {
          out.push(plain[i]!);
          continue;
        }
        const pair = words[i + 1] && JOINS.get(`${words[i]} ${words[i + 1]}`);
        if (pair) {
          out.push(pair);
          i++;
          continue;
        }
        const meant = homograph(words, i, words.join(' '));
        if (meant) {
          out.push(arpabetToIpa(meant, words[i]));
          continue;
        }
        if (!cmu.has(words[i]) && !(words[i] in LEXICON)) missing.push(words[i]);
        out.push(runningWord(words[i], plain[i + 1] ?? undefined)!);
      }
      for (let i = 0; i < out.length - 1; i++) {
        const nextVowel = /^(ɐ|ə|ᵻ|ɪ|ɛ|æ|ʌ|ʊ|ɔ|ɚ|i|u|aɪ|aʊ|eɪ|oʊ)/.test(out[i + 1]);
        // Flap across a word boundary only out of an unstressed word ("it again", not "meet in").
        if (nextVowel && !/[ˈˌ]/.test(out[i]) && /[ɑɔɜiuoeaɐəᵻɪɛæʌʊɚː]t$/.test(out[i])) out[i] = out[i].slice(0, -1) + 'ɾ';
        // Linking r: "server is".
        if (/^[ˈˌ]?(ɐ|ə|ᵻ|ɪ|ɛ|æ|ʌ|ʊ|ɔ|ɚ|i|u|aɪ|aʊ|eɪ|oʊ|ɑː|ɔː|iː|uː)/.test(out[i + 1]) && out[i].endsWith('ɚ')) out[i] += 'ɹ';
      }
      return out.join(' ');
    });
    return { clauses, chunks, missing };
  }

  function sentenceChunks(text: string) {
    const { clauses, chunks, missing } = pronounce(text);
    return { chunks, ends: clauses.map((c) => c.end), missing };
  }

  /**
   * Kitten's phoneme input for a chat line: clauses with their punctuation, always closed by a sentence mark,
   * because without one the last word runs into the end of the clip, which Kitten trims ("five" -> "fii").
   */
  function kittenPhonemes(text: string) {
    const { chunks, ends } = sentenceChunks(text);
    const joined = chunks.map((c, i) => `${c}${ends[i]}`).join(' ');
    return /[.!?]$/.test(joined) ? joined : `${joined.replace(/[,;:]$/, '')}.`;
  }

  return { wordToIpa, pronounce, sentenceChunks, kittenPhonemes };
}
