import { spawn } from 'node:child_process';
import ffmpegPathRaw from 'ffmpeg-static';

// electron-builder's asarUnpack puts the real ffmpeg.exe on disk next to the
// archive (`app.asar.unpacked/...`), but ffmpeg-static's own path resolution
// has no idea it's running under Electron and still returns the in-archive
// `app.asar` path — `child_process.spawn` calls straight into CreateProcess,
// which can't open a path inside the (single-file) asar archive, so every
// spawn fails with ENOENT in packaged builds while working fine in dev (no
// asar there). Rewrite to the unpacked path; a no-op string when unpackaged.
const ffmpegPath = ffmpegPathRaw?.replace('app.asar', 'app.asar.unpacked') ?? null;

/**
 * Hard cap on a soundboard clip's length, enforced input-side (see
 * buildTranscodeArgs). Raised 5 -> 10 so longer bits (a countdown, a sting, a
 * few seconds of elevator music) fit; `MAX_SOUNDBOARD_DURATION_MS` in shared is
 * the wire-side twin and must stay ahead of this with its slack intact.
 *
 * Changing this changes the ffmpeg argv, so any source LONGER than the old cap
 * now transcodes to different bytes and therefore a different content hash.
 * Clips already in the cache are untouched; only re-ingesting such a source
 * mints a second entry. Same bounded, one-time cost as the `-bitexact` change,
 * and unavoidable — the trim is part of what the hash describes.
 */
export const MAX_CLIP_DURATION_S = 10;

/**
 * Which consumer the output is for. The trim, filtergraph and container are
 * shared; only the channel/bitrate pair differs, and it differs for one
 * reason — whether the file is ever going to leave this machine.
 */
export type TranscodeProfile = 'soundboard' | 'sfx';

/**
 * Build the ffmpeg argv for transcoding an arbitrary local audio file into a
 * playable clip: trimmed, loudness-normalized, compressed. Pure and
 * spawn-free so the exact command shape is unit-testable.
 *
 * The `-t` trim is an INPUT-side option (before `-i`), so the demuxer never
 * reads past `MAX_CLIP_DURATION_S` of source — `dynaudnorm` downstream in the
 * same filtergraph physically cannot see audio that will be discarded.
 * Loudness normalization uses single-pass `dynaudnorm` rather than two-pass
 * `loudnorm`: for a clip this short, EBU R128 broadcast-grade accuracy isn't
 * worth a second ffmpeg spawn
 * and stderr-JSON parsing, and dynaudnorm has a built-in peak ceiling so no
 * extra limiter stage is needed. `f=200:g=5` tightens dynaudnorm's default
 * ~15s smoothing window down to something sane for a clip this short —
 * deliberately NOT retuned alongside the duration bump, since these numbers are
 * baked into the hashed output and changing them would re-mint every clip's
 * identity for a purely cosmetic gain.
 * `-progress pipe:1` gives machine-parseable progress on stdout (stderr is
 * reserved for real errors via `-loglevel error`) and doubles as the source
 * of the clip's duration, avoiding a second bundled binary (ffprobe) just to
 * read it back.
 *
 * Two PROFILES share this argv, differing only in channels and bitrate:
 *
 * - `soundboard` — **mono (`-ac 1`) at 96kbps**, and the channel count is the
 *   load-bearing half of that pair. The dominant runtime cost of the soundboard
 *   is the renderer's decoded-clip cache, and a decoded `AudioBuffer` is
 *   `channels * samples * 4` bytes of Float32 — at 10s/48kHz, stereo is 3.84MB
 *   per clip against mono's 1.92MB, and that halving applies to every cache
 *   entry at once. These clips are ALSO the ones that travel: every active clip
 *   is pulled over WebRTC by every peer in the room, so bytes on the wire are a
 *   recurring cost, not a one-off (~65KB -> ~49KB measured on a real preset).
 *   96kbps mono is roughly equivalent per-channel to 192kbps stereo, so
 *   perceptual quality goes up while the file shrinks. Stereo imaging is
 *   worthless here anyway: clips are short and mix into a voice call that is
 *   already effectively mono.
 *
 * - `sfx` — **source channel layout at 192kbps**, because none of the above
 *   applies. Custom cues are local-only (never synced, never content-hashed),
 *   there are at most `CUSTOM_SFX_SLOTS.length` of them, and they use their own
 *   small player cache rather than the soundboard's. Nothing is paid per-peer
 *   or per-room, so there is no reason to trade the user's chosen audio away —
 *   these are sounds someone deliberately picked to hear, so quality wins.
 *
 * `-ac` is an OUTPUT option, so any downmix happens after `dynaudnorm` — and
 * ffmpeg's default stereo->mono downmix averages the channels, so it cannot
 * exceed either input channel's peak and no extra limiter stage is needed.
 *
 * Bit-determinism is required only by the `soundboard` profile, whose output is
 * content-hash-addressed; cues are stored per-slot by name. The CODEC half of
 * it comes free from libmp3lame (below), but the metadata half does not and is
 * arranged explicitly by `-map_metadata -1` — see its comment in the argv.
 *
 * Codec is MP3 (libmp3lame), not the originally-planned Ogg Vorbis: empirically
 * verified (transcoding identical input twice and diffing the output) that
 * ffmpeg's Ogg muxer embeds a randomized per-file stream serial number, making
 * Vorbis output non-deterministic even for byte-identical input — which
 * silently breaks content-addressed caching (the same source clip would hash
 * differently every time it's ingested, defeating dedup both locally and
 * across peers). MP3 elementary streams have no such per-file randomness and
 * were confirmed bit-identical across repeated encodes of the same input.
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
    // Strip ALL source metadata. ffmpeg copies input tags to the output by
    // default, which silently puts the source file's ID3 (title, artist,
    // comment, ...) inside the content-hashed bytes — so the same audio hashes
    // DIFFERENTLY depending on how it happened to be tagged. Verified against
    // this exact argv: three sources with byte-identical audio and only their
    // title tag differing produced three distinct hashes (sizes differing by
    // exactly the tag-length delta). That breaks content-addressed identity in
    // both directions — re-adding a file whose tags were edited mints a
    // duplicate library entry, and two peers holding the same sound from
    // differently-tagged sources never dedup, so each pulls the other's copy
    // over WebRTC. Applied to both profiles: cues aren't hashed, but there's no
    // reason to bake a stranger's tags into either output.
    '-map_metadata', '-1',
    // The other half of "the hash is a function of the audio alone": without
    // this, ffmpeg stamps its OWN version into the output in two places — an
    // ID3 `TSSE` frame (`Lavf60.16.100`) and the encoder field of the Xing/Info
    // tag (`Lavc60.31`). Those are libavformat/libavcodec version numbers, so
    // they change on EVERY ffmpeg-static bump, and since the app auto-updates
    // that silently fragments clip identity across the user base for the whole
    // rollout window — updated peers can't dedup against un-updated ones, each
    // re-pulling bytes the other already has. `-bitexact` replaces both with a
    // constant. Verified to touch headers only: the encoded audio is
    // byte-identical with and without it, so this costs no quality.
    //
    // It does NOT make output stable across a version bump that genuinely
    // changes encoder or dynaudnorm behaviour — nothing short of pinning
    // ffmpeg does — but that's rare, where the version stamp changing is
    // certain.
    '-bitexact',
    '-af', 'dynaudnorm=f=200:g=5',
    '-ar', '48000',
    // Soundboard only. Omitted for cues, which deliberately PRESERVE the
    // source layout rather than forcing '-ac 2' — a mono source stays mono
    // instead of being pointlessly upmixed to two identical channels.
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

/**
 * Spawn ffmpeg to transcode `inputPath` into `outputPath` per
 * `buildTranscodeArgs`. Resolves with the clip's actual duration (read off
 * the last `out_time_ms` progress line) once ffmpeg reports `progress=end`
 * and exits 0; rejects with ffmpeg's stderr text (clean, thanks to
 * `-loglevel error`) on any non-zero exit or spawn failure.
 */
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
