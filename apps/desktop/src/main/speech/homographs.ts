// Words spelled alike but said differently by meaning ("I live here" / "a live stream"), picked from the
// neighbouring words, since a full part-of-speech tagger is far too heavy for one chat line.

const set = (s: string) => new Set(s.split(/\s+/));
// A word right after these is a verb ("to record", "can use", "I live").
const BEFORE_VERB = set(`to will would can could should must might may shall do does did don't doesn't didn't won't can't
  couldn't shouldn't wouldn't please let's i you we they i'll you'll we'll they'll i'd you'd we'd they'd gonna wanna
  gotta just never always`);
// A word right after these is not ("the record", "my lives", "no use").
const BEFORE_NOUN = set(`a an the this that these those my your his her its our their no any some every each of for
  one two three four five six seven eight nine ten many all extra more most new old live`);
// A verb is often followed by its object ("close the door", "use it").
const OBJECT = set('the a an it this that these those my your his her our their them him us me something everything');

function isVerb(prev: string | undefined, next: string | undefined) {
  if (prev && BEFORE_NOUN.has(prev)) return false;
  if (prev && BEFORE_VERB.has(prev)) return true;
  return next !== undefined && OBJECT.has(next);
}

const READ_PAST_BEFORE = set(`have has had i've you've we've they've i'd was were been already just he she it someone
  everyone nobody`);
const PAST_CUES = /\b(yesterday|ago|last|already|earlier|before|once)\b/;
const LIVE_ADJ_NEXT = set(`stream streams streaming music show shows chat event events broadcast broadcasts version server
  game games audio video feed tv concert performance action update updates footage coverage demo session sessions
  band recording wire ammo now right today tonight on`);
const LIVE_ADJ_PREV = set(`go going goes went gone is are was were be been it's we're they're i'm he's she's`);

/** `list` is g2p_en's homograph list (Apache-2.0), as text. */
export function createHomograph(list: string) {
  /** word -> [verb pronunciation, other], for the noun/verb stress pairs. */
  const NOUN_VERB = new Map<string, [string[], string[]]>();
  for (const line of list.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const [head, pron1, pron2, pos] = line.split('|');
    // Only its verb-keyed rows: its READ row picks the past by the wrong tag, and READ is handled below anyway.
    if (pos === 'V') NOUN_VERB.set(head.toLowerCase(), [pron1.split(' '), pron2.split(' ')]);
  }

  /** ARPAbet for `words[i]` if it is a homograph, else null. `line` is the clause, for tense cues. */
  return function homograph(words: string[], i: number, line: string): string[] | null {
    const w = words[i], prev = words[i - 1], next = words[i + 1];
    switch (w) {
      case 'read': {
        // "have read", and "have you read" with the subject between.
        const perfect = [prev, words[i - 2]].some((x) => x && READ_PAST_BEFORE.has(x));
        const past = perfect || (!(prev && BEFORE_VERB.has(prev) && prev !== 'i') && PAST_CUES.test(line));
        return past ? ['R', 'EH1', 'D'] : ['R', 'IY1', 'D'];
      }
      case 'live': {
        // Ending the clause after anything but its subject, it describes: "is the server live".
        const adj = (next && LIVE_ADJ_NEXT.has(next)) || (prev && LIVE_ADJ_PREV.has(prev)) || !prev || (!next && !BEFORE_VERB.has(prev));
        return adj ? ['L', 'AY1', 'V'] : ['L', 'IH1', 'V'];
      }
      case 'lives':
        return prev && BEFORE_NOUN.has(prev) ? ['L', 'AY1', 'V', 'Z'] : ['L', 'IH1', 'V', 'Z'];
      case 'lead':
        return ['L', 'IY1', 'D'];
      case 'wind':
        return next === 'up' || next === 'down' ? ['W', 'AY1', 'N', 'D'] : ['W', 'IH1', 'N', 'D'];
      case 'tear':
        return isVerb(prev, next) || next === 'up' || next === 'apart' ? ['T', 'EH1', 'R'] : ['T', 'IH1', 'R'];
      case 'bass':
        return ['B', 'EY1', 'S'];
      case 'wound':
        return ['W', 'UW1', 'N', 'D'];
    }
    const pair = NOUN_VERB.get(w);
    return pair ? (isVerb(prev, next) ? pair[0] : pair[1]) : null;
  };
}

