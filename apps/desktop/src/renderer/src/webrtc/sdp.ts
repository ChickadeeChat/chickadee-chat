// Pure SDP munging for Opus audio tuning. No WebRTC objects — string in,
// string out — so it stays unit-testable apart from the peerLink negotiation.

/** Opus fmtp targets for ONE m-line. */
export interface OpusTuning {
  /** Opus `maxaveragebitrate` in bits/sec to cap the encoder; omit to leave uncapped. */
  maxAverageBitrate?: number;
  /** Emit `stereo`/`sprop-stereo`: 1 when true, 0 when false, omitted when undefined. */
  stereo?: boolean;
  /** Emit `usedtx=1`. Defaults to true — DTX suits voice and chops music. */
  dtx?: boolean;
}

/** Per-m-line tuning. `screenAudio` applies to every Opus line after the first. */
export interface SdpTuning {
  mic?: OpusTuning;
  screenAudio?: OpusTuning;
}

function managedParams(opts: OpusTuning): [string, string][] {
  const managed: [string, string][] = [];
  if (opts.dtx !== false) managed.push(['usedtx', '1']);
  if (opts.maxAverageBitrate != null) {
    managed.push(['maxaveragebitrate', String(Math.round(opts.maxAverageBitrate))]);
  }
  if (opts.stereo != null) {
    const v = opts.stereo ? '1' : '0';
    managed.push(['stereo', v], ['sprop-stereo', v]);
  }
  return managed;
}

/**
 * Tune Opus on every Opus m-line of a local SDP by merging fmtp params:
 *  - `usedtx=1` unless disabled — DTX stops full frames during silence (comfort
 *    noise covers the gap), cutting upstream bandwidth in a voice-first app.
 *  - `maxaveragebitrate=<n>` — a RECEIVER-side declaration per RFC 7587, so ours
 *    caps what peers send US. Our own send cap goes through `setParameters`;
 *    measured, a cap present only in our local description is ignored outright.
 *  - `stereo`/`sprop-stereo` — omitting these is NOT "leave it alone": the spec
 *    default is 0, so saying nothing means mono.
 *
 * The mic and screen-share audio want opposite settings, so lines are split by
 * ORDINAL: peerLink adds the mic sender at construction and a screen-audio
 * sender only once a share starts, so the mic is always the FIRST Opus m-line.
 * Both peers run this same code, which is what makes the split agree across an
 * offer/answer pair — a stream id would not, because when we ANSWER, the screen
 * audio m-line belongs to the peer and our own screen stream id cannot name it.
 * Original fmtp params (minptime, useinbandfec, …) keep their order; managed
 * keys are set in place if present, else appended, so the result is idempotent.
 * Returns the SDP unchanged if no Opus payload is found.
 */
export function tuneOpusSdp(sdp: string, opts: SdpTuning = {}): string {
  const lines = sdp.split(/\r\n|\n/);
  // Map every Opus payload type from its rtpmap line.
  const opusPts = new Set<string>();
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+) opus\/48000/i.exec(line);
    if (m) opusPts.add(m[1]);
  }
  if (opusPts.size === 0) return sdp;

  // Managed pairs are built once per line-kind, in a stable append order.
  const micManaged = managedParams(opts.mic ?? {});
  const screenManaged = managedParams(opts.screenAudio ?? opts.mic ?? {});

  const mergeParams = (params: string, managed: [string, string][]): string => {
    // Preserve original key order; set managed keys in place, else append.
    const parts = params.split(';').filter((p) => p.length > 0);
    const keyOf = (p: string): string => p.split('=')[0];
    for (const [k, v] of managed) {
      const idx = parts.findIndex((p) => keyOf(p) === k);
      if (idx >= 0) parts[idx] = `${k}=${v}`;
      else parts.push(`${k}=${v}`);
    }
    return parts.join(';');
  };

  let audioSectionIndex = -1;
  const managedFor = (): [string, string][] =>
    audioSectionIndex <= 0 ? micManaged : screenManaged;

  const out: string[] = [];
  for (const line of lines) {
    if (line.startsWith('m=')) {
      if (line.startsWith('m=audio')) audioSectionIndex++;
      out.push(line);
      continue;
    }
    const fmtp = /^a=fmtp:(\d+) (.*)$/.exec(line);
    if (fmtp && opusPts.has(fmtp[1])) {
      out.push(`a=fmtp:${fmtp[1]} ${mergeParams(fmtp[2], managedFor())}`);
      continue;
    }
    out.push(line);
    // If an Opus payload has an rtpmap but no fmtp line, add one right after it.
    const rtpmap = /^a=rtpmap:(\d+) opus\/48000/i.exec(line);
    if (rtpmap && !sdp.includes(`a=fmtp:${rtpmap[1]} `)) {
      out.push(`a=fmtp:${rtpmap[1]} ${mergeParams('', managedFor())}`);
    }
  }
  return out.join('\r\n');
}

/**
 * Backward-compatible shorthand: enable Opus DTX only (no bitrate/stereo changes).
 * Kept as a named export for the existing unit tests and any callers that just
 * want DTX. New callers should prefer {@link tuneOpusSdp} with explicit options.
 */
export function enableOpusDtx(sdp: string): string {
  return tuneOpusSdp(sdp, {});
}
