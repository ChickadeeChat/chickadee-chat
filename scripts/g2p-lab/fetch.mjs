// Downloads the lab's inputs at pinned versions: CMUdict and a word-frequency list into .cache/, and, when
// G2P_LAB_TOOLS is set, Kitten nano and its symbol table into the tools folder. Existing files are kept.
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const CMU = 'https://raw.githubusercontent.com/cmusphinx/cmudict/74790861f652b15e4ac49015a90074ad62a27690';
const WORDS = 'https://raw.githubusercontent.com/first20hours/google-10000-english/d0736d492489198e4f9d650c7ab4143bc14c1e9e';
const G2P_EN = 'https://raw.githubusercontent.com/Kyubyong/g2p/c6439c274c42b9724a7fee1dc07ca6a4c68a0538';
const KITTEN_SRC = 'https://raw.githubusercontent.com/KittenML/KittenTTS/b9517e3050adced306219f8bea5f117d87ecfaa7';
const KITTEN_HF = 'https://huggingface.co/KittenML/kitten-tts-nano-0.8-fp32/resolve/e73cfb095bd949c786ccdcf3b8ab04eb36c47442';

const files = [
  [`${CMU}/cmudict.dict`, path.join(here, '.cache/cmudict.dict')],
  [`${CMU}/LICENSE`, path.join(here, '.cache/cmudict.LICENSE')],
  // Research use only (LDC licence): a measurement input, never shipped.
  [`${WORDS}/google-10000-english-usa.txt`, path.join(here, '.cache/words-10k.txt')],
  // g2p_en's letter-to-phoneme model (Apache-2.0), for words CMUdict lacks.
  [`${G2P_EN}/g2p_en/checkpoint20.npz`, path.join(here, '.cache/g2p_en.npz')],
  [`${G2P_EN}/LICENSE.txt`, path.join(here, '.cache/g2p_en.LICENSE')],
  [`${G2P_EN}/g2p_en/homographs.en`, path.join(here, '.cache/homographs.en')],
  // Kitten's licence, shipped beside its model in the voice pack.
  [`${KITTEN_SRC}/LICENSE`, path.join(here, '.cache/kitten.LICENSE')],
];
const tools = process.env.G2P_LAB_TOOLS;
if (tools) {
  const k = path.join(tools, 'kitten');
  files.push(
    [`${KITTEN_SRC}/kittenml/kittentts_legacy/onnx_model.py`, path.join(k, 'onnx_model.py')],
    [`${KITTEN_HF}/config.json`, path.join(k, 'nano-0.8-fp32/config.json')],
    [`${KITTEN_HF}/voices.npz`, path.join(k, 'nano-0.8-fp32/voices.npz')],
    [`${KITTEN_HF}/kitten_tts_nano_v0_8.onnx`, path.join(k, 'nano-0.8-fp32/model.onnx')],
  );
}

for (const [url, dest] of files) {
  if (fs.existsSync(dest)) continue;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log('fetched', path.relative(process.cwd(), dest));
}
