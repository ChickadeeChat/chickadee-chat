#!/usr/bin/env node
// Upload the voice pack built by scripts/g2p-lab/pack.mjs to the R2 bucket the app downloads it from, then
// prove (anonymously, the way the app does) that every file is reachable.
//
// Each file is stored under voice/<sha256>, so a new pack never overwrites an object an older app version
// still downloads, and the keys can be cached forever. The app pins the same hashes in main/voicePack.json.
//
// Usage: node scripts/publish-voice-pack.mjs
//   Needs $R2_ACCESS_KEY_ID and $R2_SECRET_ACCESS_KEY (see publish-r2.mjs). Run after
//   `node scripts/g2p-lab/pack.mjs`, and BEFORE releasing an app that pins the new manifest.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, publicUrl, putObject, settled, sha256 } from './r2.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACK_DIR = join(ROOT, 'scripts', 'g2p-lab', '.cache', 'voice-pack');
const { files } = JSON.parse(readFileSync(join(ROOT, 'apps', 'desktop', 'src', 'main', 'voicePack.json'), 'utf8'));

const uploads = files.map((file) => {
  let bytes;
  try {
    bytes = readFileSync(join(PACK_DIR, file.name));
  } catch {
    return fail(`missing ${file.name}: run node scripts/g2p-lab/pack.mjs first`);
  }
  if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) {
    fail(`${file.name} does not match voicePack.json: rebuild with node scripts/g2p-lab/pack.mjs`);
  }
  return { ...file, bytes };
});

for (const { name, sha256: hash, bytes } of uploads) {
  await putObject(`voice/${hash}`, bytes, {
    'cache-control': 'public, max-age=31536000, immutable',
  });
  console.log(`  uploaded ${name} (${bytes.length.toLocaleString()} bytes)`);
}

// --- verify, rather than trust the uploads above ---

for (const { name, sha256: hash, bytes } of uploads) {
  await settled(async () => {
    const res = await fetch(`${publicUrl}/voice/${hash}`, { method: 'HEAD', cache: 'no-store' });
    if (!res.ok) throw new Error(`anonymous HEAD ${name} -> HTTP ${res.status}`);
    const served = Number(res.headers.get('content-length'));
    if (served !== bytes.length) throw new Error(`${name} is ${served} bytes on R2, built ${bytes.length}`);
  });
}

console.log(`publish-voice-pack: OK. ${uploads.length} files are live and reachable anonymously`);
console.log(`  base: ${publicUrl}/voice`);
