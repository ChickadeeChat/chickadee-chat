/**
 * Runs the WebRTC encoding probe: bundles probe.ts (which imports the real
 * sdp.ts / encodingParams.ts) and drives it in a hidden Electron window.
 *
 * Answers, against the Chromium we actually ship on, questions the unit tests
 * structurally cannot: what bitrate the encoder really produces, whether a track
 * survives as stereo, and which side's SDP governs our encoder. Everything it
 * checks is stated in docs/agents/media.md; a failing line means that claim has gone stale.
 *
 *   node scripts/webrtc-probe/run.mjs          # ~2.5 minutes
 *   node scripts/webrtc-probe/run.mjs --quick  # coarser, ~1 minute
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
// rolldown arrives with vite 8, which no longer brings esbuild.
import { build } from 'rolldown';
// In a plain Node process the electron package exports the path to its binary,
// which avoids spawning the .cmd shim through a shell.
import electronBinary from 'electron';

const here = path.dirname(fileURLToPath(import.meta.url));
const quick = process.argv.includes('--quick');

await build({
  input: path.join(here, 'probe.ts'),
  output: { file: path.join(here, 'probe-bundle.js'), format: 'iife' },
  logLevel: 'warn',
});

// ELECTRON_RUN_AS_NODE is set in some agent shells; with it, `require('electron')`
// resolves through the plain CJS loader and main.cjs cannot start.
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (quick) env.PROBE_QUICK = '1';

const child = spawn(electronBinary, [path.join(here, 'main.cjs')], { env });

let out = '';
child.stdout.on('data', (d) => (out += d));
child.stderr.on('data', (d) => process.stderr.write(d));

child.on('close', (code) => {
  const line = out.trim().split('\n').filter((l) => l.startsWith('[')).pop();
  if (!line) {
    console.error('probe produced no results');
    process.exit(code || 1);
  }
  const checks = JSON.parse(line);
  let failed = 0;
  for (const c of checks) {
    if (!c.pass) failed++;
    console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.name}`);
    console.log(`      expected ${c.expected}  |  got ${c.actual}`);
  }
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
  process.exit(failed > 0 ? 1 : 0);
});
