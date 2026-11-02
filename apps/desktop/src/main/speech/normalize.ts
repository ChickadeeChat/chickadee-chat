// Chat text -> speakable clauses of tokens: numbers, money, times and shorthand become words; links, emoji and
// emoticons go; initialisms are marked to be spelled letter by letter.

export interface Token {
  word?: string;
  letters?: string;
}

export interface Clause {
  tokens: Token[];
  /** The punctuation that closed the clause ('' for none). */
  end: string;
}

/** Initialisms said as letters. */
const SPELL = new Set(`gg gl hf wp afk brb omg np irl dm btw fyi tbh idk imo ngl ftw pc tv ai rip`.split(' '));

/** Shorthand said as words. */
const EXPAND: Record<string, string> = {
  ty: 'thank you', thx: 'thanks', tysm: 'thank you so much', pls: 'please', plz: 'please', u: 'you', ur: 'your',
  k: 'okay', kk: 'okay', ok: 'okay', ppl: 'people', rn: 'right now', nvm: 'never mind', bc: 'because',
  cuz: 'because', tho: 'though', wyd: 'what are you doing', idc: 'I do not care', ikr: 'I know right',
  lmk: 'let me know', jk: 'just kidding', smh: 'shaking my head', gtg: 'got to go', g2g: 'got to go',
};

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES: [number, string][] = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];

export function numberWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred` + (n % 100 ? ` ${numberWords(n % 100)}` : '');
  for (const [size, name] of SCALES)
    if (n >= size) return `${numberWords(Math.floor(n / size))} ${name}` + (n % size ? ` ${numberWords(n % size)}` : '');
  return String(n);
}

const ORDINAL: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
function ordinalWords(n: number) {
  const words = numberWords(n).split(' ');
  const last = words.pop()!;
  const ord = ORDINAL[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return [...words, ord].join(' ');
}

function yearWords(n: number) {
  if (n >= 2000 && n < 2010) return numberWords(n);
  const hi = Math.floor(n / 100), lo = n % 100;
  return `${numberWords(hi)} ${lo === 0 ? 'hundred' : lo < 10 ? `oh ${ONES[lo]}` : numberWords(lo)}`;
}

function money(sym: string, whole: string, cents: string | undefined) {
  const unit = ({ $: ['dollar', 'cent'], '€': ['euro', 'cent'], '£': ['pound', 'penny'] } as Record<string, string[]>)[sym];
  const w = Number(whole.replace(/,/g, ''));
  const c = cents ? Number(cents.padEnd(2, '0')) : 0;
  const plural = (x: number, name: string) => `${numberWords(x)} ${name}${x === 1 ? '' : name === 'penny' ? '' : 's'}`.replace('pennys', 'pence');
  const parts = [];
  if (w || !c) parts.push(plural(w, unit[0]));
  if (c) parts.push(unit[1] === 'penny' && c !== 1 ? `${numberWords(c)} pence` : plural(c, unit[1]));
  return parts.join(' and ');
}

// Marks a token to spell, where the letters alone would read as a word ("am"); a private-use character no chat text carries.
const SPELL_MARK = '\uE000';

function time(h: string, m: string, ampm?: string) {
  const hh = Number(h), mm = Number(m);
  const mins = mm === 0 ? (ampm ? '' : " o'clock") : mm < 10 ? ` oh ${ONES[mm]}` : ` ${numberWords(mm)}`;
  return `${numberWords(hh)}${mins}${ampm ? ` ${SPELL_MARK}${ampm}` : ''}`;
}

/** Numbers, money, times and symbols to words, before tokenizing. */
function expandNumbers(text: string) {
  return text
    .replace(/([$€£])(\d[\d,]*)(?:\.(\d{1,2}))?\b/g, (_, s, w, c) => ` ${money(s, w, c)} `)
    .replace(/\b(\d{1,2}):(\d{2})\s*([ap])\.?m\.?\b/gi, (_, h, m, ap) => ` ${time(h, m, ap.toLowerCase() + 'm')} `)
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h, m) => ` ${time(h, m)} `)
    .replace(/\b(\d{1,2})\s*([ap])\.?m\.?\b/gi, (_, h, ap) => ` ${time(h, '00', ap.toLowerCase() + 'm')} `)
    .replace(/\b(\d[\d,]*)(st|nd|rd|th)\b/gi, (_, n) => ` ${ordinalWords(Number(n.replace(/,/g, '')))} `)
    .replace(/(\d+(?:\.\d+)?)%/g, (_, n) => ` ${n} percent `)
    .replace(/#(\d+)/g, (_, n) => ` number ${n} `)
    .replace(/\b(\d+)\s*-\s*(\d+)\b/g, (_, a, b) => ` ${a} to ${b} `)
    .replace(/\b(\d+)\.(\d+)\b/g, (_, a, b) => ` ${numberWords(Number(a))} point ${[...b].map((d) => ONES[Number(d)]).join(' ')} `)
    .replace(/\b\d{1,3}(?:,\d{3})+\b|\b\d+\b/g, (m) => {
      const n = Number(m.replace(/,/g, ''));
      return ` ${!m.includes(',') && n >= 1100 && n < 2100 && m.length === 4 ? yearWords(n) : numberWords(n)} `;
    })
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ');
}

// Short words chat stretches most; a stretch collapses to one of these before a rarer double-letter spelling.
const STRETCHED = new Set('so no yes ya yeah hey wow oh hi lol omg go nice please what why ugh hmm bye oops yay man bro yup nope sure okay me you we'.split(' '));

/** "sooooo" -> "so", "goooood" -> "good": a run of 3+ letters collapses to one or two, whichever is a word. */
function unstretch(word: string, known: (w: string) => boolean) {
  if (!/(.)\1\1/.test(word)) return word;
  const one = word.replace(/(.)\1{2,}/g, '$1');
  const two = word.replace(/(.)\1{2,}/g, '$1$1');
  return STRETCHED.has(one) || !known(two) ? one : two;
}

/**
 * Clauses (split where eSpeak would pause), each `{ tokens, end }`: tokens are `{ word }` to pronounce or
 * `{ letters }` to spell, and `end` is the punctuation that closed the clause ('' for none).
 * `known(word)` says whether the dictionary has a word, to tell "lol" (said) from "rss" (spelled).
 */
export function normalize(text: string, known: (w: string) => boolean): Clause[] {
  const clean = expandNumbers(
    text
      .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, ' link ')
      .replace(/(^|\s)@(\w+)/g, '$1$2')
      .replace(/(^|\s)(?:[:;=8][-']?[)(\][dDpPoO3/\\|*]+|[xX][dD]+|<3)(?=\s|$)/g, '$1')
      .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu, ' '),
  );
  const clauses: Clause[] = [];
  const parts = clean.split(/([,.!?;:]+)/);
  for (let p = 0; p < parts.length; p += 2) {
    const part = parts[p];
    // The clause's own closing mark, reduced to one: Kitten pauses on it as eSpeak's output kept it.
    const end = (parts[p + 1] ?? '').match(/[.!?]/)?.[0] ?? (parts[p + 1] ? parts[p + 1][0] : '');
    const tokens: Token[] = [];
    for (const raw of part.match(/\uE000?[A-Za-z][A-Za-z']*/g) ?? []) {
      if (raw[0] === SPELL_MARK) {
        tokens.push({ letters: raw.slice(1) });
        continue;
      }
      const lower = raw.toLowerCase();
      if (EXPAND[lower]) {
        tokens.push(...EXPAND[lower].split(' ').map((w) => ({ word: w.toLowerCase() })));
        continue;
      }
      if (SPELL.has(lower)) {
        tokens.push({ letters: lower });
        continue;
      }
      const word = unstretch(lower, known);
      const caps = raw.length >= 2 && raw.length <= 5 && raw === raw.toUpperCase();
      // No vowel at all ("rss", "gmt") or a short all-caps word the dictionary lacks: spell it.
      if ((!/[aeiouy]/.test(word) && !/^(hmm+|mm+|shh+|psst|brr+|grr+|pfft|tsk)$/.test(word)) || (caps && !known(word)))
        tokens.push({ letters: word.replace(/'/g, '') });
      else tokens.push({ word });
    }
    if (tokens.length) clauses.push({ tokens, end });
  }
  return clauses;
}
