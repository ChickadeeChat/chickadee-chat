// The speech utilityProcess: Kitten nano on onnxruntime-node, so a 0.5-3 s CPU-bound synthesis never runs on main.
// main/speech.ts forks this and talks to it over `process.parentPort`.
import { readFile } from 'node:fs/promises';
import Module from 'node:module';
import { join } from 'node:path';
import { createKitten, type Kitten, type KittenJson } from './speech/kitten';
import { createPronouncer, type Pronouncer } from './speech/pronouncer';
import type { SpeechReply, SpeechRequest } from './speechLogic';

interface Engine {
  pronouncer: Pronouncer;
  kitten: Kitten;
}

let engine: Promise<Engine> | null = null;

type Ort = typeof import('onnxruntime-node');
let ort: Ort | null = null;

// onnxruntime-node requires its binding by a fixed path inside the package, but the binding and
// onnxruntime.dll (32 MB) ship in the voice pack so the installer does not carry them; resolve it there.
function loadOrt(dir: string): Ort {
  if (ort) return ort;
  const mod = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
  const resolve = mod._resolveFilename;
  mod._resolveFilename = function (request, ...rest) {
    return request.endsWith('onnxruntime_binding.node') ? join(dir, 'onnxruntime_binding.node') : resolve.call(this, request, ...rest);
  };
  return (ort = require('onnxruntime-node') as Ort);
}

// A copy, because a Buffer's offset into Node's pool need not be 4-byte aligned.
const floats = async (file: string): Promise<Float32Array> => {
  const bytes = await readFile(file);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

async function loadEngine(dir: string): Promise<Engine> {
  const { InferenceSession, Tensor } = loadOrt(dir);
  const text = (name: string) => readFile(join(dir, name), 'utf8');
  const [cmudict, weak, joins, homographs, g2pLayout, config, g2pWeights, voices, session] = await Promise.all([
    text('cmudict.dict'),
    text('weak.json').then((s) => JSON.parse(s)),
    text('joins.txt'),
    text('homographs.en'),
    text('g2p_en.json').then((s) => JSON.parse(s)),
    text('kitten.json').then((s): KittenJson => JSON.parse(s)),
    floats(join(dir, 'g2p_en.bin')),
    floats(join(dir, 'voices.bin')),
    InferenceSession.create(join(dir, 'model.onnx'), { intraOpNumThreads: 1, interOpNumThreads: 1 }),
  ]);
  const kitten = createKitten(config, voices, async (ids, style, speed) => {
    const out = await session.run({
      input_ids: new Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
      style: new Tensor('float32', style, [1, style.length]),
      speed: new Tensor('float32', Float32Array.of(speed), [1]),
    });
    return out[session.outputNames[0]].data as Float32Array;
  });
  return { pronouncer: createPronouncer({ cmudict, weak, joins, homographs, g2pEn: { weights: g2pWeights, layout: g2pLayout } }), kitten };
}

async function handle(message: SpeechRequest): Promise<SpeechReply> {
  if (message.op === 'load') {
    engine ??= loadEngine(message.dir);
    await engine.catch((err: unknown) => {
      engine = null;
      throw err;
    });
    return { id: message.id, ok: true };
  }
  if (!engine) throw new Error('not loaded');
  const { pronouncer, kitten } = await engine;
  if (message.op === 'prepare') return { id: message.id, chunks: pronouncer.kittenChunks(message.text) };
  return { id: message.id, pcm: await kitten.render(message.phonemes, message.length, message.voice, message.rate) };
}

const port = process.parentPort;
port.on('message', ({ data }: { data: SpeechRequest }) => {
  handle(data).then(
    (reply) => port.postMessage(reply),
    (err: unknown) => port.postMessage({ id: data.id, error: err instanceof Error ? err.message : String(err) } satisfies SpeechReply),
  );
});
