import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto';
import { fingerprintOf, type HostTls } from '@chickadee/shared';

/** A certificate's pin, as a hosted address names it in `?fp=`: its DER's SHA-256, base64url. */
export const fingerprintOfDer = (der: Buffer): string => createHash('sha256').update(der).digest('base64url');

/** Whether a certificate Chromium refused may serve `url`: a `wss:` address whose `?fp=` names its SHA-256 (Electron's `sha256/<base64>`). */
export function certificateAllowed(url: string, fingerprint: string): boolean {
  const fp = fingerprintOf(url);
  return fp !== null && `sha256/${Buffer.from(fp, 'base64url').toString('base64')}` === fingerprint;
}

// DER, by hand: Node signs but cannot issue a certificate, and a dependency would be the only use of one.
const length = (n: number): Buffer => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]));
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
};
const seq = (...parts: Buffer[]): Buffer => tlv(0x30, ...parts);
const oid = (hex: string): Buffer => tlv(0x06, Buffer.from(hex, 'hex'));
const utcTime = (date: Date): Buffer => tlv(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));
const ECDSA_SHA256 = seq(oid('2a8648ce3d040302'));
const COMMON_NAME = seq(tlv(0x31, seq(oid('550403'), tlv(0x0c, Buffer.from('chickadee')))));

/**
 * A self-signed ECDSA P-256 certificate for the in-app server (Chromium refuses an Ed25519 leaf). Its dates carry no
 * weight, since trust is the fingerprint every hosted address names, so it runs to UTCTime's last year.
 */
export function mintHostTls(now = new Date()): HostTls {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x01; // a positive INTEGER with no leading zero byte
  const validity = seq(utcTime(new Date(now.getTime() - 86_400_000)), utcTime(new Date('2049-12-31T23:59:59Z')));
  const tbs = seq(tlv(0x02, serial), ECDSA_SHA256, COMMON_NAME, validity, COMMON_NAME, publicKey.export({ type: 'spki', format: 'der' }));
  const der = seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.from([0]), sign('sha256', tbs, privateKey)));
  return {
    cert: new X509Certificate(der).toString(),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    fp: fingerprintOfDer(der),
  };
}

/** Whether `value` is a certificate, the key it was issued for, and its fingerprint, checked rather than trusted from the file. */
export function isHostTls(value: unknown): value is HostTls {
  const { cert, key, fp } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  if (typeof cert !== 'string' || typeof key !== 'string' || typeof fp !== 'string') return false;
  try {
    const x509 = new X509Certificate(cert);
    return fingerprintOfDer(x509.raw) === fp && x509.checkPrivateKey(createPrivateKey(key));
  } catch {
    return false;
  }
}
