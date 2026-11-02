// Decides where speak-for-me runs Kitten: a renderer Worker on onnxruntime-web (WASM) or a utilityProcess on
// onnxruntime-node. Run under Electron's own Node so V8 and WASM match the app:
//   ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron.exe scripts/g2p-lab/bench.mjs
// Each runtime gets a fresh child process, so load time and memory are its own.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const out = path.join(here, '.cache/bench');
const SAMPLE_RATE = 24000, TRIM = 5000;

/** A clause closed by a sentence mark, as the app will send each chunk. */
const closed = (chunk, end) => `${chunk}${/[.!?]/.test(end) ? end : '.'}`;
const mb = (bytes) => Math.round(bytes / 2 ** 20);
const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];

async function child(backend) {
  const heap0 = process.memoryUsage().heapUsed;
  const { sentenceChunks } = await import('./port.mjs');
  const dictHeap = process.memoryUsage().heapUsed - heap0;
  const { MODEL_PATH, STYLE_ROWS, VOICE_ALIASES, kittenInputs, runKitten } = await import('./kitten.mjs');
  const tools = await import('./tools.mjs');

  let ort, session;
  const t0 = performance.now();
  if (backend === 'node') {
    ort = await tools.loadOrt();
    session = await ort.InferenceSession.create(MODEL_PATH, { intraOpNumThreads: 1, interOpNumThreads: 1 });
  } else {
    ort = await tools.loadOrtWeb();
    ort.env.wasm.numThreads = 1;
    session = await ort.InferenceSession.create(fs.readFileSync(MODEL_PATH), { executionProviders: ['wasm'] });
  }
  const load = performance.now() - t0;
  let rss = process.memoryUsage().rss;
  const run = async (ph, text, alias) => {
    const a = await runKitten(ort, session, kittenInputs(ph, text, alias));
    rss = Math.max(rss, process.memoryUsage().rss);
    return a;
  };
  await run('wˈɔːm ˈʌp.', 'warm up', 'Leo');

  const lines = fs.readFileSync(path.join(here, 'data/chat.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
  const firstAudio = [];
  let cpu = 0, speech = 0;
  fs.mkdirSync(out, { recursive: true });
  for (const [i, line] of lines.entries()) {
    const { chunks, ends } = sentenceChunks(line);
    for (const [c, chunk] of chunks.entries()) {
      const alias = i % 2 ? 'Bella' : 'Leo';
      const c0 = process.cpuUsage(), w0 = performance.now();
      const a = await run(closed(chunk, ends[c]), line, alias);
      const wall = performance.now() - w0, used = process.cpuUsage(c0);
      cpu += (used.user + used.system) / 1e6;
      speech += Math.max(0, a.length - TRIM) / SAMPLE_RATE;
      if (c === 0 && line.length <= 80) firstAudio.push(wall);
      if (c === 0 && i < 3) fs.writeFileSync(path.join(out, `${backend}-${i}.f32`), Buffer.from(a.buffer, a.byteOffset, a.byteLength));
    }
  }

  const result = {
    backend,
    loadMs: Math.round(load),
    cpuPerSpeechS: +(cpu / speech).toFixed(3),
    firstAudioP50Ms: Math.round(pct(firstAudio, 0.5)),
    firstAudioP95Ms: Math.round(pct(firstAudio, 0.95)),
    peakRssMB: mb(rss),
    dictHeapMB: mb(dictHeap),
    speechS: Math.round(speech),
  };

  if (backend === 'node') {
    // Loudness per voice on one sentence, to set a fixed send gain against real voices.
    result.rms = {};
    for (const alias of VOICE_ALIASES) {
      const a = (await run(closed('ðɪs ɪz hˌaʊ aɪ sˈaʊnd ɪn ðə kˈɔːl', '.'), 'this is how I sound in the call', alias)).subarray(0, -TRIM);
      let s = 0;
      for (const x of a) s += x * x;
      result.rms[alias] = +(20 * Math.log10(Math.sqrt(s / a.length))).toFixed(1);
    }
    // The longest chunk the model takes: grow one phrase until it fails or the audio stops growing with it.
    result.styleRows = STYLE_ROWS;
    const unit = 'ðə kwˈɪk bɹˈaʊn fˈɑːks dʒˈʌmps ˈoʊvɚ ðə lˈeɪzi dˈɔɡ, ';
    let prev = 0;
    for (let n = 1; n <= 24; n++) {
      const ph = `${unit.repeat(n).trim().replace(/,$/, '')}.`;
      const ids = kittenInputs(ph, 'x'.repeat(ph.length), 'Leo').ids.length;
      try {
        const len = (await run(ph, 'x'.repeat(ph.length), 'Leo')).length;
        if (len <= prev) {
          result.maxIds = `audio stops growing at ${ids} ids`;
          break;
        }
        prev = len;
        result.maxIds = `ok at ${ids} ids`;
      } catch (e) {
        result.maxIds = `fails at ${ids} ids: ${String(e.message ?? e).slice(0, 80)}`;
        break;
      }
    }
  }
  console.log(JSON.stringify(result));
}

function parent() {
  const results = {};
  for (const backend of ['node', 'web']) {
    const r = spawnSync(process.execPath, [new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), '--child', backend], {
      env: process.env,
      encoding: 'utf8',
      maxBuffer: 64 * 2 ** 20,
    });
    const last = r.stdout.trim().split(/\r?\n/).filter((l) => l.startsWith('{')).pop();
    if (!last) throw new Error(`${backend} child failed:\n${r.stderr.slice(-2000)}`);
    results[backend] = JSON.parse(last);
    console.log(JSON.stringify(results[backend]));
  }

  // Kitten adds noise on every run (native against itself differs by ~0.24), so only the lengths can match.
  const same = [0, 1, 2].every((i) => fs.statSync(path.join(out, `node-${i}.f32`)).size === fs.statSync(path.join(out, `web-${i}.f32`)).size);
  console.log(`node and web produce the same lengths: ${same}`);

  const n = results.node, w = results.web;
  const checks = [
    [`WASM CPU <= 2x native and <= 0.30 (${w.cpuPerSpeechS} vs ${n.cpuPerSpeechS})`, w.cpuPerSpeechS <= 2 * n.cpuPerSpeechS && w.cpuPerSpeechS <= 0.3],
    [`short-line p95 <= native + 500 ms and <= 1500 ms (${w.firstAudioP95Ms} vs ${n.firstAudioP95Ms})`, w.firstAudioP95Ms <= n.firstAudioP95Ms + 500 && w.firstAudioP95Ms <= 1500],
    [`cold load <= 3000 ms (${w.loadMs})`, w.loadMs <= 3000],
    [`peak RSS <= native + 150 MB (${w.peakRssMB} vs ${n.peakRssMB})`, w.peakRssMB <= n.peakRssMB + 150],
  ];
  for (const [label, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  console.log(checks.every(([, ok]) => ok) ? 'Part 1 favours the renderer Worker (run part 2).' : 'Part 1 decides: utilityProcess + onnxruntime-node.');
}

if (process.argv[2] === '--child') await child(process.argv[3]);
else parent();
