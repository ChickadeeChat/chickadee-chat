// The dev-only reference tools (eSpeak NG via `phonemizer`, ONNX Runtime, Kitten nano), installed OUTSIDE the
// repo so no GPL package ever enters its dependency tree. See README.md.
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
export const cache = path.join(here, '.cache');

export const TOOLS = process.env.G2P_LAB_TOOLS;
if (!TOOLS) throw new Error('Set G2P_LAB_TOOLS to the tools folder from README.md.');
const require = createRequire(path.join(TOOLS, 'package.json'));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);

let espeak;
/** eSpeak NG's en-us IPA for `text`, one string per clause; loaded on first use, so it never weighs on a bench. */
export const phonemize = async (text) => {
  espeak ??= (await load('phonemizer')).phonemize;
  return espeak(text, 'en-us');
};
export const loadOrt = async () => (await load('onnxruntime-node')).default;
/** ONNX Runtime's WebAssembly build, as a renderer Worker would run it. */
export const loadOrtWeb = async () => {
  const ort = await load('onnxruntime-web');
  return ort.default ?? ort;
};
export const kittenDir = path.join(TOOLS, 'kitten');
