/** Whether a certificate Chromium refused may serve `url`: a `wss:` address whose `?fp=` names its SHA-256 (Electron's `sha256/<base64>`). */
export function certificateAllowed(url: string, fingerprint: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const fp = parsed.searchParams.get('fp') ?? '';
  return parsed.protocol === 'wss:' && /^[A-Za-z0-9_-]{43}$/.test(fp) && `sha256/${Buffer.from(fp, 'base64url').toString('base64')}` === fingerprint;
}
