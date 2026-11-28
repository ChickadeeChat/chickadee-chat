#!/usr/bin/env node
// Upload the voice pack built by scripts/g2p-lab/pack.mjs to the `assets` GitHub release the app downloads it from,
// then prove (anonymously, the way the app does) that every file is reachable.
//
// Each file is stored under its <sha256> name, so a new pack never overwrites an object an older app version
// still downloads, and a name never changes content. The app pins the same hashes in main/voicePack.json.
//
// Usage: node scripts/publish-voice-pack.mjs
//   Needs `gh` logged in with write access to the repo. Run after
//   `node scripts/g2p-lab/pack.mjs`, and BEFORE releasing an app that pins the new manifest.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetsUrl, fail, publishAssets, sha256 } from './assets-release.mjs';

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

await publishAssets(uploads.map((f) => ({ name: f.sha256, bytes: f.bytes })));

console.log(`publish-voice-pack: OK. ${uploads.length} files are live and reachable anonymously`);
console.log(`  base: ${assetsUrl}`);
