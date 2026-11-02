// The R2 half shared by the publish scripts: credentials, the public feed URL, SigV4 signing, PUT and the
// verification retry. See publish-r2.mjs for why SigV4 is hand-rolled.

import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');

export const BUCKET = 'chickadee-chat-updater';
export const S3_HOST = '15994584e3a7e5984858eaa07a6d6d68.eu.r2.cloudflarestorage.com';
// R2 ignores the region but SigV4 must sign one, and it must be this.
export const REGION = 'auto';

// Prefixed with the running script's name, so each publish script reports as itself.
export function fail(msg) {
  console.error(`${basename(process.argv[1], '.mjs')}: ${msg}`);
  process.exit(1);
}

const accessKeyId = process.env.R2_ACCESS_KEY_ID;
const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
if (!accessKeyId || !secretAccessKey) {
  fail('no R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY in the environment');
}

// electron-builder.yml's publish.url is the single source of truth for the feed
// host: it is what gets baked into every client. Reading it back rather than
// repeating it here is what stops this script verifying a URL nobody reads.
const builderConfig = readFileSync(join(DESKTOP, 'electron-builder.yml'), 'utf8');
export const publicUrl = builderConfig.match(/^ {2}url:\s*(\S+)\s*$/m)?.[1];
if (!publicUrl) fail('could not read publish.url from electron-builder.yml');

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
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

export async function putObject(key, bytes, extraHeaders) {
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

// R2 is read-after-write consistent, but the public r2.dev edge can briefly 404
// a brand-new object. Retrying costs a genuine failure ~20s and nothing else.
export async function settled(read) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return await read();
    } catch (err) {
      if (attempt === 5) fail(`${err.message} (after ${attempt} attempts)`);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}
