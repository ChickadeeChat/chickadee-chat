import { spawn } from 'node:child_process';
import ffmpegPathRaw from 'ffmpeg-static';

// ffmpeg-static's path resolution has no idea it runs under Electron and returns
// the in-archive `app.asar` path, which CreateProcess cannot open — so every
// spawn fails with ENOENT in packaged builds while working fine in dev. A no-op
// string when unpackaged.
const ffmpegPath = ffmpegPathRaw?.replace('app.asar', 'app.asar.unpacked') ?? null;

/**
 * `MAX_SOUNDBOARD_DURATION_MS` in shared is the wire-side twin and must stay
 * ahead of this with its slack intact. Changing it changes the ffmpeg argv, so
 * any source LONGER than the old cap re-mints its content hash — cached clips
 * are untouched, but re-ingesting such a source creates a second entry.
 */
export const MAX_CLIP_DURATION_S = 10;

/** Trim, filtergraph and container are shared; only the channel/bitrate pair differs, on whether the file ever leaves this machine. */
export type TranscodeProfile = 'soundboard' | 'sfx';

/**
 * Pure and spawn-free, so the exact command shape is unit-testable.
 *
 * The `-t` trim is an INPUT-side option (before `-i`), so the demuxer never
 * reads past MAX_CLIP_DURATION_S and `dynaudnorm` downstream physically cannot
 * see audio that will be discarded. Single-pass `dynaudnorm` rather than
 * two-pass `loudnorm`: for a clip this short, EBU R128 accuracy isn't worth a
 * second spawn, and it has a built-in peak ceiling so no limiter stage is
 * needed. `f=200:g=5` tightens its ~15s default window — deliberately NOT
 * retuned since, being baked into the hashed output, changing it would re-mint
 * every clip's identity for a cosmetic gain.
 *
 * The profiles differ only in channels and bitrate:
 * - `soundboard` is mono at 96kbps, and MONO is the load-bearing half: a decoded
 *   AudioBuffer is `channels * samples * 4` bytes (3.84MB stereo vs 1.92MB mono
 *   at 10s/48kHz), and every active clip is ALSO pulled over WebRTC by every
 *   peer, so it is a recurring cost. Stereo imaging is worthless in a voice mix.
 * - `sfx` keeps the source layout at 192kbps: cues are local-only, never synced
 *   and never hashed, so nothing is paid per-peer and quality wins.
 *
 * `-ac` is an OUTPUT option, so the downmix happens after `dynaudnorm`, and
 * ffmpeg averages the channels so it cannot exceed either input's peak.
 *
 * Codec is MP3 (libmp3lame), NOT Ogg Vorbis: empirically verified that ffmpeg's
 * Ogg muxer embeds a randomized per-file stream serial, making output
 * non-deterministic for byte-identical input — which silently breaks
 * content-addressed dedup. Re-verify actual bytes before changing codec.
 */
export function buildTranscodeArgs(inputPath: string, outputPath: string, profile: TranscodeProfile): string[] {
  const soundboard = profile === 'soundboard';
  return [
    '-hide_banner',
    '-loglevel', 'error',
    '-y',
    '-t', String(MAX_CLIP_DURATION_S),
    '-i', inputPath,
    '-vn',
    // ffmpeg copies input tags by default, putting the source's ID3 inside the
    // content-hashed bytes — so the same audio hashes DIFFERENTLY depending on
    // how it was tagged. Verified: three sources with byte-identical audio
    // differing only in title tag produced three distinct hashes.
    '-map_metadata', '-1',
    // Without this, ffmpeg stamps its own version into an ID3 `TSSE` frame and
    // the Xing/Info encoder field. Those are libav* version numbers, so they
    // change on EVERY ffmpeg-static bump — and since the app auto-updates, that
    // fragments clip identity across the user base for the whole rollout window.
    // Touches headers only; the encoded audio is byte-identical either way.
    '-bitexact',
    '-af', 'dynaudnorm=f=200:g=5',
    '-ar', '48000',
    // Omitted for cues, which PRESERVE the source layout rather than forcing
    // '-ac 2' and upmixing a mono source to two identical channels.
    ...(soundboard ? ['-ac', '1'] : []),
    '-c:a', 'libmp3lame',
    '-b:a', soundboard ? '96k' : '192k',
    '-progress', 'pipe:1',
    '-nostats',
    outputPath,
  ];
}

export interface TranscodeProgress {
  /** 0..1, clamped, based on out_time_ms against the MAX_CLIP_DURATION_S ceiling. */
  ratio: number;
  outTimeMs: number;
}

export interface TranscodeResult {
  outputPath: string;
  durationMs: number;
}

function parseOutTimeMs(line: string): number | null {
  const match = /^out_time_ms=(\d+)$/.exec(line.trim());
  if (!match) return null;
  // ffmpeg's `-progress` reports out_time_ms in MICROseconds despite the name
  // (a long-standing, documented quirk) — convert to real milliseconds.
  return Number(match[1]) / 1000;
}

/** Resolves with the clip's actual duration, read off the last `out_time_ms` progress line. */
export function transcodeClip(
  inputPath: string,
  outputPath: string,
  profile: TranscodeProfile,
  onProgress: (progress: TranscodeProgress) => void,
): Promise<TranscodeResult> {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) {
      reject(new Error('ffmpeg binary not available for this platform/architecture'));
      return;
    }
    const child = spawn(ffmpegPath, buildTranscodeArgs(inputPath, outputPath, profile), { windowsHide: true });

    let lastOutTimeMs = 0;
    let stdoutTail = '';
    let stderrText = '';
    let settled = false;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdoutTail += chunk;
      const lines = stdoutTail.split('\n');
      stdoutTail = lines.pop() ?? '';
      for (const line of lines) {
        const outTimeMs = parseOutTimeMs(line);
        if (outTimeMs != null) {
          lastOutTimeMs = outTimeMs;
          onProgress({ ratio: Math.min(1, Math.max(0, outTimeMs / (MAX_CLIP_DURATION_S * 1000))), outTimeMs });
        }
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderrText += chunk;
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve({ outputPath, durationMs: Math.round(lastOutTimeMs) });
      } else {
        reject(new Error(stderrText.trim() || `ffmpeg exited with code ${code}`));
      }
    });
  });
}
