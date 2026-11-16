import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { certificateAllowed, isHostTls, mintHostTls } from './hostTlsLogic';

const der = Buffer.from('a certificate, in shape alone');
const FINGERPRINT = `sha256/${createHash('sha256').update(der).digest('base64')}`;
const FP = createHash('sha256').update(der).digest('base64url');
const OTHER = createHash('sha256').update('another').digest('base64url');

describe('certificateAllowed', () => {
  it('lets a wss address through when its fp names the certificate presented', () => {
    expect(certificateAllowed(`wss://203.0.113.7:28080/?fp=${FP}`, FINGERPRINT)).toBe(true);
    expect(certificateAllowed(`wss://[2001:db8::1]:28080/?fp=${FP}`, FINGERPRINT)).toBe(true);
  });

  it('refuses an address that names no fingerprint, or another one', () => {
    for (const url of ['wss://203.0.113.7:28080/', `wss://203.0.113.7:28080/?fp=${OTHER}`, `wss://203.0.113.7:28080/?fp=${FP.slice(1)}`, `wss://203.0.113.7:28080/?fp=${FP}!`]) {
      expect(certificateAllowed(url, FINGERPRINT), url).toBe(false);
    }
  });

  it('refuses anything but a WebSocket, so a page or fetch never rides a hosted certificate', () => {
    expect(certificateAllowed(`https://203.0.113.7:28080/?fp=${FP}`, FINGERPRINT)).toBe(false);
    expect(certificateAllowed(`ws://203.0.113.7:28080/?fp=${FP}`, FINGERPRINT)).toBe(false);
    expect(certificateAllowed('not a url', FINGERPRINT)).toBe(false);
  });
});

describe('mintHostTls', () => {
  const tls = mintHostTls(new Date('2026-11-16T12:00:00Z'));

  it('issues a P-256 certificate for its own key, named by the SHA-256 every hosted address carries', () => {
    const x509 = new X509Certificate(tls.cert);
    expect(x509.publicKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
    expect(x509.verify(x509.publicKey)).toBe(true);
    expect(x509.checkPrivateKey(createPrivateKey(tls.key))).toBe(true);
    expect(tls.fp).toBe(createHash('sha256').update(x509.raw).digest('base64url'));
    expect(certificateAllowed(`wss://192.168.1.5:28081/?fp=${tls.fp}`, `sha256/${createHash('sha256').update(x509.raw).digest('base64')}`)).toBe(true);
  });

  it('runs from the day before it was minted to the last year UTCTime holds', () => {
    const x509 = new X509Certificate(tls.cert);
    expect(new Date(x509.validFrom).toISOString()).toBe('2026-11-15T12:00:00.000Z');
    expect(new Date(x509.validTo).toISOString()).toBe('2049-12-31T23:59:59.000Z');
  });

  it('mints a new key and certificate each time', () => {
    expect(mintHostTls().fp).not.toBe(tls.fp);
  });
});

describe('isHostTls', () => {
  const tls = mintHostTls();
  const other = mintHostTls();

  it('takes a certificate with its own key and fingerprint', () => {
    expect(isHostTls(tls)).toBe(true);
  });

  it("refuses another fingerprint, another certificate's key, or anything not one", () => {
    for (const value of [{ ...tls, fp: other.fp }, { ...tls, key: other.key }, { ...tls, cert: 'not a certificate' }, { cert: '', key: '', fp: '' }, undefined, 'tls']) {
      expect(isHostTls(value)).toBe(false);
    }
  });
});
