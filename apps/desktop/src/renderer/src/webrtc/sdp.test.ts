import { describe, it, expect } from 'vitest';
import { enableOpusDtx, tuneOpusSdp } from './sdp';

describe('enableOpusDtx', () => {
  it('appends usedtx=1 to an existing Opus fmtp line', () => {
    const sdp = ['v=0', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10;useinbandfec=1'].join('\r\n');
    const out = enableOpusDtx(sdp);
    expect(out).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
  });

  it('is idempotent — does not duplicate usedtx', () => {
    const sdp = ['a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10;usedtx=1'].join('\r\n');
    const out = enableOpusDtx(sdp);
    expect(out).toBe(sdp);
    // and re-running our own output changes nothing
    expect(enableOpusDtx(enableOpusDtx(sdp))).toBe(sdp);
  });

  it('inserts an fmtp line when an Opus payload has none', () => {
    const sdp = ['a=rtpmap:111 opus/48000/2', 'a=rtpmap:96 VP8/90000'].join('\r\n');
    const out = enableOpusDtx(sdp).split('\r\n');
    const idx = out.indexOf('a=rtpmap:111 opus/48000/2');
    expect(out[idx + 1]).toBe('a=fmtp:111 usedtx=1');
  });

  it('returns the SDP unchanged when there is no Opus payload', () => {
    const sdp = ['v=0', 'a=rtpmap:96 VP8/90000', 'a=fmtp:96 max-fr=30'].join('\n');
    expect(enableOpusDtx(sdp)).toBe(sdp);
  });

  it('handles multiple Opus payload types', () => {
    const sdp = [
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10',
      'a=rtpmap:63 opus/48000/2',
      'a=fmtp:63 minptime=10',
    ].join('\r\n');
    const out = enableOpusDtx(sdp);
    expect(out).toContain('a=fmtp:111 minptime=10;usedtx=1');
    expect(out).toContain('a=fmtp:63 minptime=10;usedtx=1');
  });
});

describe('tuneOpusSdp', () => {
  const base = ['v=0', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10;useinbandfec=1'].join('\r\n');

  /** The fmtp params for the Nth Opus line, as a set — substring matching is unsafe
   *  here because `stereo=1` is a substring of `sprop-stereo=1`. */
  const fmtpParams = (sdp: string, nth = 0): string[] => {
    const lines = sdp.split('\r\n').filter((l) => l.startsWith('a=fmtp:'));
    return lines[nth].replace(/^a=fmtp:\d+ /, '').split(';');
  };

  it('applies DTX by default and preserves existing fmtp params', () => {
    const out = tuneOpusSdp(base, {});
    expect(out).toContain('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1');
  });

  it('adds maxaveragebitrate when given', () => {
    const out = tuneOpusSdp(base, { mic: { maxAverageBitrate: 48000 } });
    expect(fmtpParams(out)).toEqual(
      expect.arrayContaining(['useinbandfec=1', 'usedtx=1', 'maxaveragebitrate=48000']),
    );
  });

  it('rounds a fractional bitrate', () => {
    const out = tuneOpusSdp(base, { mic: { maxAverageBitrate: 24000.7 } });
    expect(fmtpParams(out)).toContain('maxaveragebitrate=24001');
  });

  it('writes stereo=0 explicitly, since an omitted stereo param already means mono', () => {
    const params = fmtpParams(tuneOpusSdp(base, { mic: { stereo: false } }));
    expect(params).toContain('stereo=0');
    expect(params).toContain('sprop-stereo=0');
  });

  it('writes stereo=1 on both halves when asked', () => {
    const params = fmtpParams(tuneOpusSdp(base, { mic: { stereo: true } }));
    expect(params).toContain('stereo=1');
    expect(params).toContain('sprop-stereo=1');
  });

  it('omits stereo entirely when the option is undefined', () => {
    const params = fmtpParams(tuneOpusSdp(base, { mic: { maxAverageBitrate: 48000 } }));
    expect(params.some((p) => p.startsWith('stereo='))).toBe(false);
    expect(params.some((p) => p.startsWith('sprop-stereo='))).toBe(false);
  });

  it('omits usedtx when dtx is false', () => {
    const params = fmtpParams(tuneOpusSdp(base, { mic: { dtx: false } }));
    expect(params).not.toContain('usedtx=1');
  });

  it('is idempotent — re-tuning the same options changes nothing', () => {
    const opts = { mic: { maxAverageBitrate: 48000, stereo: false } };
    const once = tuneOpusSdp(base, opts);
    expect(tuneOpusSdp(once, opts)).toBe(once);
  });

  it('overrides a pre-existing managed value in place', () => {
    const sdp = ['a=rtpmap:111 opus/48000/2', 'a=fmtp:111 stereo=1;maxaveragebitrate=64000'].join('\r\n');
    const params = fmtpParams(tuneOpusSdp(sdp, { mic: { maxAverageBitrate: 24000, stereo: false } }));
    expect(params).toContain('stereo=0');
    expect(params).toContain('maxaveragebitrate=24000');
    expect(params).not.toContain('stereo=1');
    expect(params).not.toContain('maxaveragebitrate=64000');
  });

  it('inserts an fmtp line with the managed params when none exists', () => {
    const sdp = ['a=rtpmap:111 opus/48000/2', 'a=rtpmap:96 VP8/90000'].join('\r\n');
    const out = tuneOpusSdp(sdp, { mic: { maxAverageBitrate: 32000, stereo: false } }).split('\r\n');
    const idx = out.indexOf('a=rtpmap:111 opus/48000/2');
    expect(out[idx + 1]).toBe('a=fmtp:111 usedtx=1;maxaveragebitrate=32000;stereo=0;sprop-stereo=0');
  });

  it('returns the SDP unchanged when there is no Opus payload', () => {
    const sdp = ['v=0', 'a=rtpmap:96 VP8/90000'].join('\r\n');
    expect(tuneOpusSdp(sdp, { mic: { maxAverageBitrate: 48000, stereo: false } })).toBe(sdp);
  });
});

describe('tuneOpusSdp — the mic / screen-audio m-line split', () => {
  // Two audio m-lines in peerLink's own order: the mic sender is added at link
  // construction, a screen-audio sender only once a share starts.
  const twoLines = [
    'v=0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=1',
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    'a=rtpmap:96 VP8/90000',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=1',
  ].join('\r\n');

  const tuning = {
    mic: { maxAverageBitrate: 48000, stereo: false, dtx: true },
    screenAudio: { maxAverageBitrate: 128000, stereo: true, dtx: false },
  };

  const paramsOfEachFmtp = (sdp: string): string[][] =>
    sdp
      .split('\r\n')
      .filter((l) => l.startsWith('a=fmtp:'))
      .map((l) => l.replace(/^a=fmtp:\d+ /, '').split(';'));

  it('caps the FIRST audio m-line as mono voice', () => {
    const [mic] = paramsOfEachFmtp(tuneOpusSdp(twoLines, tuning));
    expect(mic).toContain('maxaveragebitrate=48000');
    expect(mic).toContain('stereo=0');
    expect(mic).toContain('sprop-stereo=0');
    expect(mic).toContain('usedtx=1');
  });

  it('gives the SECOND audio m-line stereo, its own bitrate, and no DTX', () => {
    const [, screen] = paramsOfEachFmtp(tuneOpusSdp(twoLines, tuning));
    expect(screen).toContain('maxaveragebitrate=128000');
    expect(screen).toContain('stereo=1');
    expect(screen).toContain('sprop-stereo=1');
    expect(screen).not.toContain('usedtx=1');
  });

  it('leaves a mic-only session (no share) entirely on the mic tuning', () => {
    const oneLine = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10',
    ].join('\r\n');
    const [mic] = paramsOfEachFmtp(tuneOpusSdp(oneLine, tuning));
    expect(mic).toContain('maxaveragebitrate=48000');
    expect(mic).toContain('stereo=0');
  });

  it('falls back to the mic tuning when no screenAudio is supplied', () => {
    const [, screen] = paramsOfEachFmtp(
      tuneOpusSdp(twoLines, { mic: { maxAverageBitrate: 40000, stereo: false } }),
    );
    expect(screen).toContain('maxaveragebitrate=40000');
    expect(screen).toContain('stereo=0');
  });

  it('is idempotent across both lines', () => {
    const once = tuneOpusSdp(twoLines, tuning);
    expect(tuneOpusSdp(once, tuning)).toBe(once);
  });

  it('an SDP with no m= lines at all still tunes as the mic', () => {
    // enableOpusDtx's own fixtures have no m= sections; the counter starts at -1
    // so those must not fall through to the screen-audio branch.
    const noSections = ['a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10'].join('\r\n');
    const [mic] = paramsOfEachFmtp(tuneOpusSdp(noSections, tuning));
    expect(mic).toContain('maxaveragebitrate=48000');
    expect(mic).toContain('stereo=0');
  });
});
