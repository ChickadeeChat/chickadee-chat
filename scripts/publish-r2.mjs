#!/usr/bin/env node
// Upload a built release to the Cloudflare R2 bucket electron-updater reads,
// then prove (anonymously, the way a packaged app does) that the update is
// actually reachable.
//
// The GitHub repo is private, so it serves nothing: R2 is the only distribution
// channel, for first-time downloads as well as updates. electron-builder's
// `generic` provider has no publisher of its own (it only writes latest.yml and
// bakes the feed URL into app-update.yml), so this is the upload half.
//
// SigV4 is hand-rolled against node:crypto rather than pulled from an SDK: it is
// three PUTs of a well-specified HMAC chain whose failure mode is an immediate,
// loud 403, and it keeps `npm ci` free of a dependency used nowhere else. It was
// cross-checked byte-for-byte against the `aws4` package before it shipped.
//
// Usage: node scripts/publish-r2.mjs
//   Needs $R2_ACCESS_KEY_ID and $R2_SECRET_ACCESS_KEY (an R2 API token with
//   Object Read & Write on the bucket below). Run after a build: the root
//   `npm run release` does both.

import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, publicUrl, putObject, settled } from './r2.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = join(ROOT, 'apps', 'desktop');
const RELEASE_DIR = join(DESKTOP, 'release');

const MANIFEST = 'latest.yml';

const { version } = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8'));

// A tag pushed without the version bump would rebuild the live version and overwrite it on R2, reporting success.
const tag = process.env.GITHUB_REF_NAME;
if (tag && tag !== `v${version}`) fail(`tag ${tag} does not match apps/desktop/package.json version ${version}: bump it or retag`);

const installer = `Chickadee-Chat-${version}-installer.exe`;

// latest.yml goes LAST, deliberately. It is the only file a client reads to
// decide an update exists, so publishing it before the installer it names opens
// a window where every client that checks gets a 404 on the download.
const uploads = [
  { key: installer },
  { key: `${installer}.blockmap` },
  // No-cache so a manual curl (and the verification below) can't be answered by
  // a stale CDN copy. electron-updater already busts this with its own
  // ?noCache= query, but only for the manifest, never for a debugging read.
  { key: MANIFEST, headers: { 'content-type': 'text/yaml', 'cache-control': 'no-cache' } },
];

for (const upload of uploads) {
  const path = join(RELEASE_DIR, upload.key);
  try {
    upload.size = statSync(path).size;
  } catch {
    fail(`missing build artifact ${upload.key}: run the build first (npm run dist)`);
  }
  upload.bytes = readFileSync(path);
}

for (const { key, bytes, size, headers } of uploads) {
  await putObject(key, bytes, headers);
  console.log(`  uploaded ${key} (${size.toLocaleString()} bytes)`);
}

// --- verify, rather than trust the uploads above ---

const manifest = await settled(async () => {
  const res = await fetch(`${publicUrl}/${MANIFEST}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`anonymous ${publicUrl}/${MANIFEST} -> HTTP ${res.status}`);
  return res.text();
});

const declared = manifest.match(/^version:\s*(.+)$/m)?.[1]?.trim();
if (declared !== version) fail(`${MANIFEST} declares version "${declared}", expected "${version}"`);

// The manifest names the file clients download. A space here means artifactName
// went back to ${productName} and every download URL now carries a %20 that the
// object key does not.
const declaredPath = manifest.match(/^path:\s*(.+)$/m)?.[1]?.trim();
if (declaredPath !== installer) fail(`${MANIFEST} points at "${declaredPath}", expected "${installer}"`);

const expectedSize = uploads.find((u) => u.key === installer).size;
await settled(async () => {
  const res = await fetch(`${publicUrl}/${installer}`, { method: 'HEAD', cache: 'no-store' });
  if (!res.ok) throw new Error(`anonymous HEAD ${installer} -> HTTP ${res.status}`);
  const served = Number(res.headers.get('content-length'));
  if (served !== expectedSize) throw new Error(`${installer} is ${served} bytes on R2, built ${expectedSize}`);
});

console.log(`publish-r2: OK. ${version} is live and reachable anonymously`);
console.log(`  installer: ${publicUrl}/${installer}`);
