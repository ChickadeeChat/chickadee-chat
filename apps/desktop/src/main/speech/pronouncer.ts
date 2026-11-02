// The pronunciation pipeline, chat text -> Kitten's eSpeak-style IPA, over injected data so the voice pack's
// files (or a test fixture) are all it needs. Pure: no Node or Electron imports.
import { alignVowels, arpabetToIpa, createG2p, LEXICON, parseCmudict, type WeakWords } from './g2p';
import { createHomograph } from './homographs';
import { normalize } from './normalize';
import { createOovPredictor, type G2pEnWeights } from './oov';

/** Kitten fails past ~540 symbol ids; a chunk stays well under. */
export const MAX_CHUNK_CHARS = 480;

export interface PronouncerData {
  cmudict: string;
  weak: WeakWords;
  joins: string;
  homographs: string;
  g2pEn: G2pEnWeights;
}

export interface KittenChunk {
  phonemes: string;
  /**
   * The clause's characters in the normalized text with its closing mark, as Kitten measures its own chunk
   * text: it picks a voice's style row by that length, and one character off changes the pacing (~12%).
   */
  length: number;
}

export function createPronouncer(data: PronouncerData, predict = createOovPredictor(data.g2pEn)) {
  const cmu = parseCmudict(data.cmudict);
  const g2p = createG2p({ cmu, weak: data.weak, joins: data.joins, homograph: createHomograph(data.homographs), predict });

  /** One entry per clause, each closed by a sentence mark and none longer than MAX_CHUNK_CHARS. */
  function kittenChunks(text: string): KittenChunk[] {
    const { clauses, chunks } = g2p.pronounce(text);
    return clauses.flatMap(({ tokens, end }, i) => {
      const text = tokens.map((t) => t.word ?? t.letters!).join(' ').length;
      const closed = `${chunks[i]}${/[.!?]/.test(end) ? end : '.'}`;
      if (closed.length <= MAX_CHUNK_CHARS) return [{ phonemes: closed, length: text + 1 }];
      const pieces: string[] = [];
      let piece = '';
      for (const word of chunks[i].split(' ')) {
        if (piece && piece.length + 1 + word.length + 1 > MAX_CHUNK_CHARS) {
          pieces.push(piece);
          piece = word;
        } else piece = piece ? `${piece} ${word}` : word;
      }
      pieces.push(piece);
      return pieces.map((p) => ({ phonemes: `${p}.`, length: Math.max(1, Math.round((text * p.length) / chunks[i].length)) + 1 }));
    });
  }

  return { cmu, lexicon: LEXICON, arpabetToIpa, alignVowels, normalize, kittenChunks, ...g2p };
}

export type Pronouncer = ReturnType<typeof createPronouncer>;
