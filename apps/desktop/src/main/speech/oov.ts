// g2p_en's letter-to-phoneme GRU encoder-decoder (Apache-2.0), ported: spells a word CMUdict lacks as ARPAbet.

export interface G2pEnWeights {
  weights: Float32Array;
  /** `offset` counts floats into `weights`. */
  layout: { name: string; shape: number[]; offset: number }[];
}

interface Matrix {
  shape: number[];
  data: Float32Array;
}

const GRAPHEMES = ['<pad>', '<unk>', '</s>', ...'abcdefghijklmnopqrstuvwxyz'];
const PHONEMES = ['<pad>', '<unk>', '<s>', '</s>', ...`AA0 AA1 AA2 AE0 AE1 AE2 AH0 AH1 AH2 AO0 AO1 AO2 AW0 AW1 AW2 AY0 AY1 AY2 B CH D DH
  EH0 EH1 EH2 ER0 ER1 ER2 EY0 EY1 EY2 F G HH IH0 IH1 IH2 IY0 IY1 IY2 JH K L M N NG OW0 OW1 OW2 OY0 OY1 OY2 P R S SH T TH
  UH0 UH1 UH2 UW UW0 UW1 UW2 V W Y Z ZH`.split(/\s+/)];

const row = (m: Matrix, i: number) => m.data.subarray(i * m.shape[1], (i + 1) * m.shape[1]);

/** y = M x + b for a row-major (out, in) matrix. */
function affine(m: Matrix, x: Float32Array, b: Matrix): Float32Array {
  const [rows, cols] = m.shape;
  const y = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    let s = b.data[r];
    const o = r * cols;
    for (let c = 0; c < cols; c++) s += m.data[o + c] * x[c];
    y[r] = s;
  }
  return y;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** The predictor reads the weights on its first word, so a pronouncer that never meets an unknown word never touches them. */
export function createOovPredictor({ weights, layout }: G2pEnWeights): (word: string) => string[] {
  let W: Record<string, Matrix> | undefined;

  /** PyTorch's GRU cell: gates ordered r, z, n. */
  function gru(x: Float32Array, h: Float32Array, p: string): Float32Array {
    const w = W!;
    const gi = affine(w[`${p}_w_ih`], x, w[`${p}_b_ih`]);
    const gh = affine(w[`${p}_w_hh`], h, w[`${p}_b_hh`]);
    const n = h.length;
    const out = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const r = sigmoid(gi[k] + gh[k]);
      const z = sigmoid(gi[n + k] + gh[n + k]);
      const c = Math.tanh(gi[2 * n + k] + r * gh[2 * n + k]);
      out[k] = (1 - z) * c + z * h[k];
    }
    return out;
  }

  return (word) => {
    W ??= Object.fromEntries(
      layout.map(({ name, shape, offset }) => [
        name,
        { shape, data: weights.subarray(offset, offset + shape.reduce((a, b) => a * b, 1)) },
      ]),
    );
    const hidden = W.enc_w_hh.shape[1];
    let h: Float32Array = new Float32Array(hidden);
    for (const ch of [...word.toLowerCase(), '</s>']) {
      const idx = GRAPHEMES.indexOf(ch);
      h = gru(row(W.enc_emb, idx < 0 ? 1 : idx), h, 'enc');
    }
    const out: string[] = [];
    let prev = 2;
    for (let i = 0; i < 20; i++) {
      h = gru(row(W.dec_emb, prev), h, 'dec');
      const logits = affine(W.fc_w, h, W.fc_b);
      let best = 0;
      for (let k = 1; k < logits.length; k++) if (logits[k] > logits[best]) best = k;
      if (best === 3) break;
      out.push(PHONEMES[best]);
      prev = best;
    }
    return out;
  };
}
