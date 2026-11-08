# G2P lab

A prototype of our own English pronunciation step (text to eSpeak-NG-style IPA) for Kitten TTS, so the app can
ship Kitten without eSpeak NG, which is GPL-3.0. eSpeak runs only on a developer machine, as the reference the
scores compare against.

`kittenPhonemes(text)` is the whole pipeline, chat line in, Kitten's phoneme string out. The implementation is
the TypeScript port in `apps/desktop/src/main/speech/` (pure functions over injected data, so the app's utility
process and this lab run the same code); `port.mjs` bundles it with rolldown into `.cache/port.mjs`, feeds it the
lab's data and re-exports its functions, and every lab script imports from there. The port's pieces:

- `normalize.ts`: numbers, money, times, links, emoji, shorthand and stretched words to clauses of words and
  spelled initialisms.
- `g2p.ts`: CMUdict (BSD-2) plus a small chat lexicon, converted with eSpeak's conventions, then running-speech
  rules (weak words, joined pairs, flaps across words); every line ends in a sentence mark, or Kitten's fixed
  end trim cuts the last word.
- `homographs.ts`: "read", "live", "close", "use" and g2p_en's noun/verb pairs, picked from neighbouring words.
- `oov.ts`: g2p_en's letter-to-phoneme model (Apache-2.0) for words no dictionary has.
- `pronouncer.ts`: `createPronouncer(data)` wires them together and adds `kittenChunks` (one closed, length-capped
  phoneme string per clause).

Lab-only:

- `kitten.mjs`, `npz.mjs`: Kitten nano inference for the listening comparison.
- `pack.mjs`: builds the voice pack the app downloads (model, voices, pronunciation data, licences, and the onnxruntime engine binaries from the app's pinned `onnxruntime-node`) into
  `.cache/voice-pack/` and writes the manifest `apps/desktop/src/main/voicePack.json`; `scripts/publish-voice-pack.mjs` uploads it.

## Setup

The reference tools install into a folder OUTSIDE the repo, so no GPL package enters its dependency tree:

```bash
npm install --prefix <tools-folder> phonemizer onnxruntime-node
export G2P_LAB_TOOLS=<tools-folder>
node scripts/g2p-lab/fetch.mjs       # CMUdict + word list into .cache/; Kitten nano into the tools folder
node scripts/g2p-lab/reference.mjs   # eSpeak's output for the word list and data/chat.txt, into .cache/
```

`.cache/` is gitignored: it holds downloads and eSpeak output, neither of which belongs in the repo.

## Scores

- `node scripts/g2p-lab/eval-lines.mjs [n] [-v]`: running speech on `data/chat.txt`, chunked at punctuation as
  eSpeak does; the number that matters, because Kitten hears whole sentences.
- `node scripts/g2p-lab/eval-words.mjs [n]`: the 10k most frequent words said alone, weighted by frequency, with
  the top mismatch patterns.
- `node scripts/g2p-lab/tally.mjs [phoneRegex] [min]`: eSpeak's unstressed vowel by spelling, the evidence for
  the spelling rules.
- `node scripts/g2p-lab/ab.mjs`: Kitten nano speaking the same lines from eSpeak's phonemes and from ours, as
  WAV pairs in `.cache/ab/`.
- `node scripts/g2p-lab/check-normalize.mjs`, `check-homographs.mjs`: expected readings where eSpeak is no
  reference (it reads 😂 as "face with tears of joy" and every "read" as present).
- `node scripts/g2p-lab/parity.mjs <module> > out.json`: dumps the pipeline's output (chat lines, check inputs, the 10k
  words) for diffing one implementation against another; `port.mjs` is the module to dump.
- `node scripts/g2p-lab/tail.mjs [--raw]`: where speech ends against Kitten's end trim; `--raw` drops the
  closing sentence mark to show the cut-off it prevents.

## Engine host

`ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron.exe scripts/g2p-lab/bench.mjs` (needs
`onnxruntime-web` in the tools folder too) measures Kitten nano on onnxruntime-node against onnxruntime-web, one
thread each, under Electron's own Node, over `data/chat.txt` chunked at clauses. On a Ryzen 5 5600X, 2026-11-02:

- native: 0.128 CPU-s per speech-second, first audio p50 520 ms / p95 734 ms, load 0.9 s, peak RSS 324 MB;
- WASM: 0.34 CPU-s per speech-second (2.7x), first audio p50 1.4 s / p95 2.0 s, load 0.8 s, peak RSS 413 MB.

So speak-for-me runs Kitten in a `utilityProcess` on onnxruntime-node. The same run found: one chunk fails past
~540 ids (the model's 512-position text encoder), the voice style tables have 400 rows, the voices measure
-17.6 dB (Leo) to -21.7 dB (Rosie) RMS on one sentence, and Kitten adds noise on every run, so two runs of one
input match in length but not sample for sample.

## Our voices

The app ships four voices of its own, blends of Kitten's style tables row by row (`BLENDS` in `pack.mjs`), each at
its own speed, because Kitten's speed priors (0.8 for most voices) leave them far slower than chat and their pace
differs per voice (Bella 110, Kiki 170 words a minute at speed 1.0). The pack carries the eight stock tables whole
(`voices.bin`) and each voice as a recipe in `kitten.json`, and `speech/kitten.ts` blends the one row a chunk needs
as it renders, so a Custom voice can blend the same tables; a recipe with no measured speed runs at its stock
voices' weighted speed (`STOCK_SPEEDS` in `pack.mjs`, measured the same way). `node scripts/g2p-lab/pace.mjs [--target 165]
[--lines 20] [--samples] Leo "Bella*0.3+Rosie*0.7" ...` measures words per minute at several speeds over
`data/chat.txt` chunked as the app chunks it, interpolates the speed for the target, and with `--samples` writes
`.cache/pace/<voice>-<speed>.wav`. Picked by ear on 2026-11-03, at 165 words a minute:

- Rose: Bella 0.3 + Rosie 0.7, speed 1.27, -21.6 dB RMS;
- Lilly: Luna 0.3 + Kiki 0.7, speed 1.03, -21.5 dB;
- Julian: Leo 0.3 + Bruno 0.7, speed 1.08, -18.0 dB;
- Milo: Jasper 0.3 + Hugo 0.7, speed 1.05, -20.3 dB.

The RMS (the bench sentence at each voice's speed) sets the send gain in `voiceOut.ts`, so every voice reaches the
call equally loud. The stock voices at their own speeds, measured the same way on 2026-11-08 (power mean of 10 runs;
runs differ by under 0.1 dB): Bella -21.2, Luna -20.5, Rosie -21.5, Kiki -20.7, Jasper -21.5, Bruno -18.9, Hugo -20.6,
Leo -17.5 dB. A Custom voice's level interpolates between its two voices in dB, and over the four voices above and
ten more blends (cross-gender included, at their weighted speeds) the worst error was 0.92 dB (Lilly); those weighted
speeds were 1.6% off the measured ones on average and 3.2% at worst, over 22 blends. A changed blend or speed ships as a new pack: `pack.mjs`, then `publish-voice-pack.mjs`, before
an app pinning the new manifest.

## Data

- `data/chat.txt`: chat-style test lines, written for this lab.
- `data/weak.json`, `data/joins.txt`: each common word's stress class in running speech (`u` unstressed, `s`
  secondary, with its reduced form where ours differs) and the word pairs spoken as one, regenerated by
  `derive-weak.mjs` from eSpeak in the carrier phrase "big ___ dog". They are facts about English speech, observed
  from eSpeak's output, not copied from its code or dictionaries.
