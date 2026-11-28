#!/usr/bin/env node
// Writes apps/desktop/out/THIRD_PARTY_NOTICES.txt (shipped beside the exe via
// electron-builder `extraFiles`) from what actually ships: the packages named
// by the bundle's source maps plus the production tree electron-builder packs.
// A shipped package with no licence file must be covered by an EXTRAS entry,
// or this exits 1: MIT/Apache/BSD/OFL need their text to travel with the code.
// Run after `electron-vite build --sourcemap`; needs only node_modules and the
// vendored texts in apps/desktop/resources/licenses/, so it works offline in CI.

import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = join(ROOT, 'apps', 'desktop');
const OUT = join(DESKTOP, 'out');
const LIC = 'apps/desktop/resources/licenses';

// group 'package' covers a shipped npm package that carries no licence file;
// the others are headings for code compiled into the app, assets, and the voice
// pack the app downloads. `files` are repo-relative.
const EXTRAS = [
  { group: 'package', name: 'lazy-val', license: 'MIT', url: 'https://github.com/develar/lazy-val', files: [`${LIC}/lazy-val.LICENSE`], note: 'The package and its repository ship no licence file; standard MIT text, per its package.json `license` and `author`.' },
  { group: 'package', name: 'onnxruntime-node', license: 'MIT', url: 'https://github.com/microsoft/onnxruntime', files: [`${LIC}/ONNXRuntime.LICENSE`, `${LIC}/ONNXRuntime.ThirdPartyNotices.txt`], note: 'Texts from ONNX Runtime v1.31.1 (https://github.com/microsoft/onnxruntime/tree/v1.31.1).' },
  { group: 'package', name: 'onnxruntime-common', license: 'MIT', url: 'https://github.com/microsoft/onnxruntime', files: [`${LIC}/ONNXRuntime.LICENSE`], note: 'Text from ONNX Runtime v1.31.1.' },
  { group: 'compiled', name: 'Electron', license: 'MIT', url: 'https://github.com/electron/electron', files: ['node_modules/electron/LICENSE'], note: 'Chromium, Node.js and V8 notices are in LICENSES.chromium.html beside the exe.' },
  { group: 'compiled', name: 'node-addon-api', license: 'MIT', url: 'https://github.com/nodejs/node-addon-api', files: ['node_modules/node-addon-api/LICENSE.md'], note: 'Header-only; compiled into the native .node modules.' },
  { group: 'compiled', name: 'C++/WinRT', license: 'MIT', url: 'https://github.com/microsoft/cppwinrt', files: [`${LIC}/cppwinrt.LICENSE`], note: 'Compiled into the win-tts native module.' },
  { group: 'compiled', name: 'LAME', license: 'LGPL-2.1 (offered as LGPL-2.0-or-later)', url: 'https://lame.sourceforge.io/', files: [`${LIC}/LAME.txt`], note: 'The MP3 encoder inside wasm-media-encoders. LGPL asks the text to accompany the binary; it ships as its own replaceable mp3-*.wasm file.' },
  { group: 'compiled', name: 'RNNoise', version: '2022.1.0 (Shiguredo fork)', license: 'BSD-3-Clause', url: 'https://github.com/shiguredo/rnnoise', files: [`${LIC}/rnnoise.COPYING`], note: 'Compiled into the web-noise-suppressor wasm.' },
  { group: 'compiled', name: 'rnnoise-wasm', version: '2022.2.0', license: 'Apache-2.0', url: 'https://github.com/shiguredo/rnnoise-wasm', files: [`${LIC}/rnnoise-wasm.LICENSE`], note: 'Compiled into the web-noise-suppressor wasm.' },
  { group: 'assets', name: '@fontsource/outfit', license: 'OFL-1.1', url: 'https://github.com/fontsource/font-files', files: ['node_modules/@fontsource/outfit/LICENSE'], note: 'The Outfit font.' },
  { group: 'assets', name: 'Fluent Emoji Flat', license: 'MIT', url: 'https://github.com/microsoft/fluentui-emoji', files: [`${LIC}/fluentui-emoji.LICENSE`], note: 'Emoji font by Microsoft.' },
  { group: 'assets', name: 'emojibase-data', version: '16.0.3', license: 'MIT', url: 'https://github.com/milesj/emojibase', files: [`${LIC}/emojibase.LICENSE`], note: 'Emoji names and keywords, generated into the app.' },
  { group: 'assets', name: 'Room icons (game-icons.net)', license: 'CC BY 3.0', url: 'https://creativecommons.org/licenses/by/3.0/', inline: 'Icons by the game-icons.net contributors (https://game-icons.net/), licensed CC BY 3.0: https://creativecommons.org/licenses/by/3.0/', files: [] },
  { group: 'voice', name: 'ONNX Runtime (onnxruntime.dll, onnxruntime_binding.node)', version: '1.31.1', license: 'MIT', url: 'https://github.com/microsoft/onnxruntime/tree/v1.31.1', files: [`${LIC}/ONNXRuntime.LICENSE`], note: 'Its third-party notices are listed under onnxruntime-node above.' },
  { group: 'voice', name: 'Kitten TTS nano 0.8', license: 'Apache-2.0', url: 'https://github.com/KittenML/KittenTTS', files: [`${LIC}/KittenTTS.LICENSE`] },
  { group: 'voice', name: 'g2p_en', license: 'Apache-2.0', url: 'https://github.com/Kyubyong/g2p', files: [`${LIC}/g2p_en.LICENSE.txt`] },
  { group: 'voice', name: 'CMU Pronouncing Dictionary', license: 'BSD-2-Clause', url: 'https://github.com/cmusphinx/cmudict', files: [`${LIC}/cmudict.LICENSE`] },
];

const HEADINGS = {
  compiled: 'Compiled into the app',
  assets: 'Assets',
  voice: 'Voice pack (downloaded on demand)',
};

const fail = (msg) => {
  console.error(`third-party-notices: ${msg}`);
  process.exit(1);
};

const readText = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n').trimEnd();
const rule = '='.repeat(72);
const band = '#'.repeat(72);

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

function packageDirOf(path) {
  const parts = path.split(/[\\/]/);
  const i = parts.lastIndexOf('node_modules');
  if (i === -1) return null;
  const len = parts[i + 1].startsWith('@') ? 2 : 1;
  return parts.slice(0, i + 1 + len).join('/');
}

const dirs = new Set();

if (!existsSync(OUT)) fail('apps/desktop/out is missing; run electron-vite build --sourcemap first');
const maps = [...walk(OUT)].filter((p) => p.endsWith('.map'));
if (maps.length === 0) fail('out/ holds no .map files; build with --sourcemap so the bundle scan sees what is bundled');
for (const map of maps) {
  const { sources = [] } = JSON.parse(readFileSync(map, 'utf8'));
  for (const s of sources) {
    const dir = packageDirOf(resolve(dirname(map), s));
    if (dir) dirs.add(dir);
  }
}

const tree = JSON.parse(
  execSync('npm ls --omit=dev --all --json --workspace @chickadee/desktop', {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  }),
);

function locate(name, fromDir) {
  for (let d = fromDir; ; d = dirname(d)) {
    const p = join(d, 'node_modules', name);
    if (existsSync(join(p, 'package.json'))) return p.replace(/\\/g, '/');
    if (dirname(d) === d) fail(`cannot locate ${name} from ${fromDir}`);
  }
}

function visit(deps, fromDir) {
  for (const [name, node] of Object.entries(deps ?? {})) {
    if (!node.version) continue;
    const dir = locate(name, fromDir);
    dirs.add(dir);
    visit(node.dependencies, dir);
  }
}
visit(tree.dependencies?.['@chickadee/desktop']?.dependencies ?? tree.dependencies, DESKTOP);

const LICENSE_FILE = /^(licen[cs]e|copying|notice)/i;
const entries = [];
const missing = [];
const used = new Set();

for (const dir of dirs) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (pkg.name.startsWith('@chickadee/')) continue;
  const license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? (pkg.licenses ?? []).map((l) => l.type).join(' OR ');
  const files = readdirSync(dir).filter((f) => LICENSE_FILE.test(f) && statSync(join(dir, f)).isFile()).sort();
  let texts = files.map((f) => readText(join(dir, f)));
  let note;
  let url = pkg.homepage ?? '';
  if (files.length === 0) {
    const extra = EXTRAS.find((e) => e.group === 'package' && e.name === pkg.name);
    if (!extra) {
      missing.push(`${pkg.name}@${pkg.version}`);
      continue;
    }
    used.add(extra);
    texts = extra.files.map((f) => readText(join(ROOT, f)));
    note = extra.note;
    url = extra.url;
  }
  entries.push({ sort: pkg.name, name: `${pkg.name} ${pkg.version}`, license: license || 'UNKNOWN', url, note, texts });
}

if (missing.length > 0) fail(`no licence text for shipped package(s): ${missing.join(', ')}. Vendor the text into ${LIC} and add an EXTRAS entry.`);
for (const e of EXTRAS) {
  if (e.group === 'package' && !used.has(e)) fail(`EXTRAS covers ${e.name}, which no longer ships or now carries a licence file; remove the entry`);
}

const render = (e) =>
  [rule, e.name, `License: ${e.license}`, ...(e.url ? [e.url] : []), ...(e.note ? [e.note] : []), '', ...e.texts.flatMap((t) => [t, ''])].join('\n');

entries.sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));
const sections = [
  'THIRD-PARTY NOTICES\n\nCopyright (c) 2026 The Chickadee Chat contributors. Chickadee Chat is licensed under the\nGNU Affero General Public License, version 3 only (AGPL-3.0-only); its text is in LICENSE.txt.\nThe software and assets below ship with it, or are downloaded by it, under their own licences.\n',
  `${band}\nnpm packages\n${band}\n`,
  ...entries.map(render),
];
let count = entries.length;
for (const [group, heading] of Object.entries(HEADINGS)) {
  sections.push(`${band}\n${heading}\n${band}\n`);
  for (const e of EXTRAS.filter((x) => x.group === group)) {
    const texts = e.files.map((f) => {
      const p = join(ROOT, f);
      if (!existsSync(p)) fail(`${e.name}: ${f} is missing`);
      return readText(p);
    });
    if (e.inline) texts.push(e.inline);
    sections.push(render({ name: `${e.name}${e.version ? ' ' + e.version : ''}`, license: e.license, url: e.url, note: e.note, texts }));
    count++;
  }
}

const body = sections.join('\n') + '\n';
writeFileSync(join(OUT, 'THIRD_PARTY_NOTICES.txt'), body, 'utf8');
console.log(`third-party-notices: ${count} entries, ${Buffer.byteLength(body)} bytes`);
console.log([...entries.map((e) => e.name), ...EXTRAS.filter((e) => e.group !== 'package').map((e) => e.name)].join('\n'));
