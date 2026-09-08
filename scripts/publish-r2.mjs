#!/usr/bin/env node
// Upload a built release to the Cloudflare R2 bucket electron-updater reads,
// then prove — anonymously, the way a packaged app does — that the update is
// actually reachable.
//
// The GitHub repo is private, so it serves nothing: R2 is the only distribution
// channel, for first-time downloads as well as updates. electron-builder's
// `generic` provider has no publisher of its own (it only writes latest.yml and
// bakes the feed URL into app-update.yml), so this is the upload half.
//
// SigV4 is hand-rolled against node:crypto rather than pulled from an SDK: it is
// four PUTs of a well-specified HMAC chain whose failure mode is an immediate,
// loud 403, and it keeps `npm ci` free of a dependency used nowhere else. It was
// cross-checked byte-for-byte against the `aws4` package before it shipped.
//
// Usage: node scripts/publish-r2.mjs
//   Needs $R2_ACCESS_KEY_ID and $R2_SECRET_ACCESS_KEY (an R2 API token with
//   Object Read & Write on the bucket below). Run after a build — the root
//   `npm run release` does both.

import { createHash, createHmac } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = join(ROOT, 'apps', 'desktop');
const RELEASE_DIR = join(DESKTOP, 'release');

const BUCKET = 'chickadee-chat-updater';
const S3_HOST = '15994584e3a7e5984858eaa07a6d6d68.eu.r2.cloudflarestorage.com';
// R2 ignores the region but SigV4 must sign one, and it must be this.
const REGION = 'auto';
const MANIFEST = 'latest.yml';

function fail(msg) {
  console.error(`publish-r2: ${msg}`);
  process.exit(1);
}

const accessKeyId = process.env.R2_ACCESS_KEY_ID;
const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
if (!accessKeyId || !secretAccessKey) {
  fail('no R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY in the environment');
}

const { version } = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8'));

// electron-builder.yml's publish.url is the single source of truth for the feed
// host — it is what gets baked into every client. Reading it back rather than
// repeating it here is what stops this script verifying a URL nobody reads.
const builderConfig = readFileSync(join(DESKTOP, 'electron-builder.yml'), 'utf8');
const publicUrl = builderConfig.match(/^ {2}url:\s*(\S+)\s*$/m)?.[1];
if (!publicUrl) fail('could not read publish.url from electron-builder.yml');

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

// AWS Signature Version 4, S3 flavour. Returns the headers to send.
function signRequest({ method, key, payloadHash, headers }) {
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const canonicalPath = `/${BUCKET}/${key}`
    .split('/')
    .map(encodeURIComponent)
    .join('/');

  const signed = {};
  for (const [name, value] of Object.entries(headers)) signed[name.toLowerCase()] = String(value).trim();
  signed.host = S3_HOST;
  signed['x-amz-content-sha256'] = payloadHash;
  signed['x-amz-date'] = amzDate;

  const names = Object.keys(signed).sort();
  const canonicalHeaders = names.map((n) => `${n}:${signed[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [method, canonicalPath, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/${REGION}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');

  let signingKey = Buffer.from(`AWS4${secretAccessKey}`, 'utf8');
  for (const part of [dateStamp, REGION, 's3', 'aws4_request']) signingKey = hmac(signingKey, part);
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  signed.authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { headers: signed, canonicalPath };
}

async function putObject(key, bytes, extraHeaders) {
  const headers = { 'content-type': 'application/octet-stream', ...extraHeaders };
  const { headers: signed, canonicalPath } = signRequest({
    method: 'PUT',
    key,
    payloadHash: sha256(bytes),
    headers,
  });
  const res = await fetch(`https://${S3_HOST}${canonicalPath}`, {
    method: 'PUT',
    headers: signed,
    body: bytes,
  });
  if (!res.ok) fail(`PUT ${key} -> HTTP ${res.status}: ${(await res.text()).slice(0, 400)}`);
}

const installer = `Chickadee-Chat-${version}-installer.exe`;
const portable = `Chickadee-Chat-${version}-portable.exe`;

// latest.yml goes LAST, deliberately. It is the only file a client reads to
// decide an update exists, so publishing it before the installer it names opens
// a window where every client that checks gets a 404 on the download.
const uploads = [
  { key: installer },
  { key: `${installer}.blockmap` },
  { key: portable },
  // No-cache so a manual curl (and the verification below) can't be answered by
  // a stale CDN copy. electron-updater already busts this with its own
  // ?noCache= query, but only for the manifest — never for a debugging read.
  { key: MANIFEST, headers: { 'content-type': 'text/yaml', 'cache-control': 'no-cache' } },
];

for (const upload of uploads) {
  const path = join(RELEASE_DIR, upload.key);
  try {
    upload.size = statSync(path).size;
  } catch {
    fail(`missing build artifact ${upload.key} — run the build first (npm run dist)`);
  }
  upload.bytes = readFileSync(path);
}

for (const { key, bytes, size, headers } of uploads) {
  await putObject(key, bytes, headers);
  console.log(`  uploaded ${key} (${size.toLocaleString()} bytes)`);
}

// --- verify, rather than trust the uploads above ---

// R2 is read-after-write consistent, but the public r2.dev edge can briefly 404
// a brand-new object. Retrying costs a genuine failure ~20s and nothing else.
async function settled(read) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return await read();
    } catch (err) {
      if (attempt === 5) fail(`${err.message} (after ${attempt} attempts)`);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}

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

console.log(`publish-r2: OK — ${version} is live and reachable anonymously`);
console.log(`  installer: ${publicUrl}/${installer}`);
console.log(`  portable:  ${publicUrl}/${portable}`);
