#!/usr/bin/env node
// Upload the complete source of the wasm-media-encoders version we ship (its tag plus the LAME fork it pins as a
// submodule, which GitHub's own tag archives leave out) to R2, where the Legal tab links it: LGPL-2.1 section 6
// asks us to offer the library's corresponding source from the same place we distribute the app.
//
// Usage: node scripts/publish-lame-source.mjs
//   Needs $R2_ACCESS_KEY_ID and $R2_SECRET_ACCESS_KEY (see publish-r2.mjs). Run whenever the
//   wasm-media-encoders pin in apps/desktop/package.json changes, BEFORE releasing that app.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, publicUrl, putObject, settled } from './r2.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(ROOT, 'apps', 'desktop', 'package.json'), 'utf8')).devDependencies[
  'wasm-media-encoders'
];
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`wasm-media-encoders must be pinned exactly, found ${version}`);

const name = `wasm-media-encoders-${version}`;
const key = `source/${name}.tar.gz`;
const tmp = mkdtempSync(join(tmpdir(), 'lame-source-'));
let bytes;
try {
  execFileSync(
    'git',
    ['clone', '--quiet', '--depth', '1', '--branch', `v${version}`, '--recurse-submodules', '--shallow-submodules',
      'https://github.com/arseneyr/wasm-media-encoders.git', name],
    { cwd: tmp, stdio: 'inherit' },
  );
  // Relative paths only: Git Bash's tar reads "C:" in an absolute path as a remote host.
  execFileSync('tar', ['-czf', 'source.tar.gz', '--exclude=.git', name], { cwd: tmp, stdio: 'inherit' });
  bytes = readFileSync(join(tmp, 'source.tar.gz'));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

await putObject(key, bytes, { 'content-type': 'application/gzip' });
console.log(`  uploaded ${key} (${bytes.length.toLocaleString()} bytes)`);

await settled(async () => {
  const res = await fetch(`${publicUrl}/${key}`, { method: 'HEAD', cache: 'no-store' });
  if (!res.ok) throw new Error(`anonymous HEAD ${key} -> HTTP ${res.status}`);
  const served = Number(res.headers.get('content-length'));
  if (served !== bytes.length) throw new Error(`${key} is ${served} bytes on R2, built ${bytes.length}`);
});

console.log(`publish-lame-source: OK. ${publicUrl}/${key}`);
