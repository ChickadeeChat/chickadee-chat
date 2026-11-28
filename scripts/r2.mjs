// The R2 half of the bridge release's publish: credentials, the public feed URL, SigV4 signing and PUT.
// See publish-r2.mjs for why SigV4 is hand-rolled.

import { createHmac } from 'node:crypto';
import { fail, sha256 } from './assets-release.mjs';

export const BUCKET = 'chickadee-chat-updater';
export const S3_HOST = '15994584e3a7e5984858eaa07a6d6d68.eu.r2.cloudflarestorage.com';
// R2 ignores the region but SigV4 must sign one, and it must be this.
export const REGION = 'auto';

const accessKeyId = process.env.R2_ACCESS_KEY_ID;
const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
if (!accessKeyId || !secretAccessKey) {
  fail('no R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY in the environment');
}

// The bucket installs older than the bridge release read (their app-update.yml names it).
export const publicUrl = 'https://pub-58673297dc7149ee80049f93159ae0eb.r2.dev';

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
