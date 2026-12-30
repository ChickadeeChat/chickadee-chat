/**
 * Measures what sharing a window costs the sharer (CPU, GPU, memory, power) at 1 and 4 viewers, once per
 * hardware H.264 encoder, using the app's own capture constraints and default stage encoding.
 *
 * The viewers and the shared window live in a second Electron process, so only the sharer is counted.
 * Windows only. The shared window sits one pixel inside the right screen edge and never takes focus.
 *
 *   node scripts/encoder-bench/run.mjs                          # 3 rounds, ~2.5 minutes
 *   node scripts/encoder-bench/run.mjs --quick                  # 1 round, noisier
 *   node scripts/encoder-bench/run.mjs --against <electron.exe> # adds another Electron build
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import electronBinary from 'electron';
import { build } from 'rolldown';
import { WebSocketServer } from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const rounds = process.argv.includes('--quick') ? 1 : 3;
const againstAt = process.argv.indexOf('--against');
const RAMP_MS = 3000;
const MEASURE_MS = { 1: 5000, 4: 8000 };

// mDNS candidates do not resolve between the two processes; occlusion would stop the nearly off-screen source.
const BASE_OFF = 'WebRtcHideLocalIpsWithMdns,CalculateNativeWinOcclusion';
const cases = [
  { name: 'default', exe: electronBinary, off: BASE_OFF },
  { name: 'D3D12 off', exe: electronBinary, off: `${BASE_OFF},D3D12VideoEncodeAccelerator` },
];
if (againstAt > 0) cases.push({ name: 'against', exe: process.argv[againstAt + 1], off: BASE_OFF });

await build({
  input: path.join(here, 'share.ts'),
  output: { file: path.join(here, 'share-bundle.js'), format: 'iife' },
  logLevel: 'warn',
});

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const profiles = mkdtempSync(path.join(tmpdir(), 'chickadee-encoder-bench-'));

const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
await new Promise((r) => wss.on('listening', r));
const { port } = wss.address();
const sockets = {};
const onReady = {};
const calls = new Map();
wss.on('connection', (socket, req) => {
  const who = req.url.slice(1);
  sockets[who] = socket;
  socket.on('message', (raw) => {
    if (who === 'share') return sockets.view.send(String(raw));
    if (who === 'view') return sockets.share.send(String(raw));
    const m = JSON.parse(raw);
    if (m.ready) return onReady[who](m);
    const call = calls.get(m.id);
    calls.delete(m.id);
    if (m.err) call.reject(new Error(m.err));
    else call.resolve(m.ok);
  });
});

const orTimeout = (promise, what) =>
  Promise.race([promise, sleep(25_000, null, { ref: false }).then(() => Promise.reject(new Error(`timed out: ${what}`)))]);

let callId = 0;
const run = (role, code) =>
  orTimeout(
    new Promise((resolve, reject) => {
      calls.set(++callId, { resolve, reject });
      sockets[`${role}-main`].send(JSON.stringify({ id: callId, code }));
    }),
    `${role} ${code}`,
  );

const children = new Set();
function stop(child) {
  children.delete(child);
  try {
    execFileSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' });
  } catch {} // already gone
}

let launches = 0;
async function launch(exe, role, off, source = '') {
  const ready = new Promise((r) => (onReady[`${role}-main`] = r));
  const args = [path.join(here, 'main.cjs'), `--disable-features=${off}`, `--user-data-dir=${path.join(profiles, String(launches++))}`];
  const child = spawn(exe, [...args, `--bench-role=${role}`, `--bench-port=${port}`, `--bench-source=${source}`], { env, stdio: 'ignore' });
  children.add(child);
  const info = await orTimeout(ready, `${role} start`);
  await run(role, `start(${port})`);
  return { child, info };
}

const sampler = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'sampler.ps1')], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const samples = createInterface({ input: sampler.stdout })[Symbol.asyncIterator]();
const nextSample = async () => JSON.parse((await orTimeout(samples.next(), 'sampler')).value);
const sample = (pid) => {
  sampler.stdin.write(`${pid}\n`);
  return nextSample();
};

/** Whole-card watts over the window, so other apps count too; NaN without an NVIDIA card. */
function watchPower() {
  const smi = spawn('nvidia-smi', ['--query-gpu=power.draw', '--format=csv,noheader,nounits', '-lms', '500']);
  let out = '';
  smi.on('error', () => {});
  smi.stdout.on('data', (d) => (out += d));
  return () => {
    smi.kill();
    const watts = out.split('\n').map(parseFloat).filter(Number.isFinite);
    return watts.reduce((a, b) => a + b, 0) / watts.length;
  };
}

async function measure(pid, viewerCount) {
  await run('share', `viewers(${viewerCount})`);
  await sleep(RAMP_MS);
  const power = watchPower();
  const [a, sent0, seen0] = [await sample(pid), await run('share', 'stats()'), await run('view', 'stats()')];
  await sleep(MEASURE_MS[viewerCount]);
  const [sent1, seen1, b] = [await run('share', 'stats()'), await run('view', 'stats()'), await sample(pid)];

  const cpu = (kind) =>
    b.procs.reduce((sum, p) => {
      const from = a.procs.find((q) => q.pid === p.pid);
      return from && (!kind || p.kind === kind) ? sum + (100 * (p.cpuMs - from.cpuMs)) / (p.atMs - from.atMs) : sum;
    }, 0);
  const gpu = (engine) => (100 * ((b.gpu[engine] ?? 0) - (a.gpu[engine] ?? 0))) / (b.gpuAt - a.gpuAt);
  const perLink = (to, from, f) => to.reduce((sum, s, i) => sum + f(s, from[i]), 0) / to.length;
  return {
    encoder: sent1[0].encoder,
    'CPU total, % of a core': cpu(),
    '  main': cpu('main'),
    '  renderer': cpu('renderer'),
    '  GPU process': cpu('gpu-process'),
    'GPU encoder, %': gpu('VideoEncode'),
    'GPU 3D, %': gpu('3D'),
    'GPU copy, %': gpu('Copy'),
    'card power, W': power(),
    'private memory, MB': b.procs.reduce((sum, p) => sum + p.memMB, 0),
    'encode time, ms': perLink(sent1, sent0, (s, f) => (1000 * (s.encodeS - f.encodeS)) / (s.frames - f.frames)),
    'average QP': perLink(sent1, sent0, (s, f) => (s.qp - f.qp) / (s.frames - f.frames)),
    'Mbps per viewer': perLink(sent1, sent0, (s, f) => (8 * (s.bytes - f.bytes)) / (s.t - f.t) / 1000),
    'fps decoded': perLink(seen1, seen0, (s, f) => (1000 * (s.frames - f.frames)) / (s.t - f.t)),
    freezes: perLink(seen1, seen0, (s, f) => s.freezes - f.freezes),
  };
}

const results = [];
try {
  await nextSample();
  const { info } = await launch(electronBinary, 'view', BASE_OFF);
  for (let round = 0; round < rounds; round++) {
    // Rotated so drift in the machine's load does not favour one case.
    for (const c of cases.map((_, i) => cases[(i + round) % cases.length])) {
      await run('view', 'reset()');
      const sharer = await launch(c.exe, 'share', c.off, info.source);
      c.versions = sharer.info.versions;
      for (const viewers of [1, 4]) results.push({ c, viewers, ...(await measure(sharer.child.pid, viewers)) });
      stop(sharer.child);
    }
  }
} finally {
  children.forEach(stop);
  sampler.kill();
  wss.close();
  rmSync(profiles, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

for (const c of cases) {
  const encoders = [...new Set(results.filter((r) => r.c === c).map((r) => r.encoder))].join(', ');
  console.log(`${c.name}: Electron ${c.versions.electron}, Chromium ${c.versions.chrome}, ${encoders}`);
}
for (const viewers of [1, 4]) {
  console.log(`\n${`${viewers} viewer(s), median [range]`.padEnd(32)}${cases.map((c) => c.name.padEnd(24)).join('')}`);
  for (const metric of Object.keys(results[0]).slice(3)) {
    const cells = cases.map((c) => {
      const v = results.filter((r) => r.c === c && r.viewers === viewers).map((r) => r[metric]).sort((x, y) => x - y);
      return `${v[v.length >> 1].toFixed(1)} [${v[0].toFixed(1)}-${v.at(-1).toFixed(1)}]`.padEnd(24);
    });
    console.log(metric.padEnd(32) + cells.join(''));
  }
}
process.exit();
