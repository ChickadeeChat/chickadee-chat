export interface LegalNotice {
  name: string;
  license: string;
  licenseUrl: string;
  note?: string;
  sourceUrl?: string;
}

export const LEGAL_NOTICES: LegalNotice[] = [
  {
    name: 'Electron',
    license: 'MIT',
    licenseUrl: 'https://github.com/electron/electron/blob/main/LICENSE',
    note: 'Bundles Chromium, Node.js, and V8; their full third-party notices are included with the installed application as LICENSES.chromium.html.',
  },
  {
    name: 'React & React DOM',
    license: 'MIT',
    licenseUrl: 'https://github.com/facebook/react/blob/main/LICENSE',
  },
  {
    name: 'lucide-react',
    license: 'ISC',
    licenseUrl: 'https://github.com/lucide-icons/lucide/blob/main/LICENSE',
    note: 'Icon set used throughout the interface. A subset of icons is additionally MIT-licensed, derived from the Feather project.',
  },
  {
    name: 'Outfit (font)',
    license: 'SIL Open Font License 1.1',
    licenseUrl: 'https://openfontlicense.org/',
  },
  {
    name: 'Fluent Emoji Flat (font)',
    license: 'MIT',
    licenseUrl: 'https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE',
    note: 'Emoji by Microsoft, bundled so every user sees the same emoji.',
    sourceUrl: 'https://github.com/microsoft/fluentui-emoji',
  },
  {
    name: 'emojibase-data',
    license: 'MIT',
    licenseUrl: 'https://github.com/milesj/emojibase/blob/master/LICENSE',
    note: 'Emoji shortcodes and search keywords.',
    sourceUrl: 'https://github.com/milesj/emojibase',
  },
  {
    name: 'wasm-media-encoders',
    license: 'MIT',
    licenseUrl: 'https://github.com/arseneyr/wasm-media-encoders/blob/master/LICENSE',
    note: 'WebAssembly build of the LAME MP3 encoder, used to process Soundboard clips and custom sounds.',
    sourceUrl: 'https://github.com/arseneyr/wasm-media-encoders',
  },
  {
    name: 'LAME',
    license: 'LGPL-2.1 (offered as LGPL-2.0-or-later)',
    licenseUrl: 'https://www.gnu.org/licenses/old-licenses/lgpl-2.1.txt',
    note: 'The MP3 encoder compiled into wasm-media-encoders. It ships as its own mp3-*.wasm file inside resources/app.asar, loaded at runtime, so you can replace it with your own build. The licence text is in THIRD_PARTY_NOTICES.txt.',
    // Built and uploaded by scripts/publish-lame-source.mjs; the version must match the wasm-media-encoders pin.
    sourceUrl: 'https://github.com/ChickadeeChat/chickadee-chat/releases/download/assets/wasm-media-encoders-0.7.0.tar.gz',
  },
  {
    name: 'web-noise-suppressor',
    license: 'MIT',
    licenseUrl: 'https://github.com/sapphi-red/web-noise-suppressor/blob/main/LICENSE',
    note: 'Copyright (c) 2022 翠 / green. Runs Strong noise suppression on the microphone.',
    sourceUrl: 'https://github.com/sapphi-red/web-noise-suppressor',
  },
  {
    name: 'rnnoise-wasm',
    license: 'Apache-2.0',
    licenseUrl: 'https://github.com/shiguredo/rnnoise-wasm/blob/2022.2.0/LICENSE',
    note: 'WebAssembly build of RNNoise by Shiguredo Inc., compiled into web-noise-suppressor.',
    sourceUrl: 'https://github.com/shiguredo/rnnoise-wasm',
  },
  {
    name: 'RNNoise',
    license: 'BSD-3-Clause',
    licenseUrl: 'https://github.com/shiguredo/rnnoise/blob/2022.1.0/COPYING',
    note: 'Copyright (c) 2021, Shiguredo Inc.; 2017, Mozilla; 2007-2017, Jean-Marc Valin; 2005-2017, Xiph.Org Foundation; 2003-2004, Mark Borgerding. The noise suppression model, from Shiguredo\'s fork.',
    sourceUrl: 'https://github.com/xiph/rnnoise',
  },
  {
    name: 'ONNX Runtime (onnxruntime-node)',
    license: 'MIT',
    licenseUrl: 'https://github.com/microsoft/onnxruntime/blob/main/LICENSE',
    note: 'Runs the text-to-speech model on the CPU.',
    sourceUrl: 'https://github.com/microsoft/onnxruntime',
  },
  {
    name: 'Kitten TTS nano 0.8',
    license: 'Apache-2.0',
    licenseUrl: 'https://github.com/KittenML/KittenTTS/blob/b9517e3050adced306219f8bea5f117d87ecfaa7/LICENSE',
    note: 'Speech model in the voice pack, downloaded on demand. The built-in voices are blends of its voices.',
    sourceUrl: 'https://huggingface.co/KittenML/kitten-tts-nano-0.8-fp32',
  },
  {
    name: 'g2p_en',
    license: 'Apache-2.0',
    licenseUrl: 'https://github.com/Kyubyong/g2p/blob/c6439c274c42b9724a7fee1dc07ca6a4c68a0538/LICENSE.txt',
    note: 'Letter-to-sound model and homograph list in the voice pack, converted for our pronunciation step.',
    sourceUrl: 'https://github.com/Kyubyong/g2p',
  },
  {
    name: 'CMU Pronouncing Dictionary',
    license: 'BSD-2-Clause',
    licenseUrl: 'https://github.com/cmusphinx/cmudict/blob/74790861f652b15e4ac49015a90074ad62a27690/LICENSE',
    note: 'Copyright (C) 1993-2015 Carnegie Mellon University. Pronunciations in the voice pack.',
    sourceUrl: 'https://github.com/cmusphinx/cmudict',
  },
  {
    name: 'Room icons (game-icons.net)',
    license: 'CC BY 3.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
    note: 'Icons by the game-icons.net contributors.',
    sourceUrl: 'https://game-icons.net/',
  },
];
