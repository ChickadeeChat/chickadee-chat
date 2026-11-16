import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { certificateAllowed } from './hostTlsLogic';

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
