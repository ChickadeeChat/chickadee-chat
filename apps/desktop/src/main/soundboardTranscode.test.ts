import { describe, expect, it } from 'vitest';
import { MAX_CLIP_DURATION_S, buildTranscodeArgs } from './soundboardTranscode';

const soundboardArgs = buildTranscodeArgs('C:/in/airhorn.wav', 'C:/out/abc123.mp3', 'soundboard');
const sfxArgs = buildTranscodeArgs('C:/in/beep.wav', 'C:/out/join.mp3', 'sfx');

// Everything except the channel/bitrate pair is deliberately identical between
// the two profiles — one pipeline, two output targets.
describe.each([
  ['soundboard', soundboardArgs],
  ['sfx', sfxArgs],
] as const)('buildTranscodeArgs — shared shape (%s)', (_profile, args) => {
  it('trims INPUT-side, before -i, so discarded audio never reaches the filtergraph', () => {
    const tIndex = args.indexOf('-t');
    const iIndex = args.indexOf('-i');
    expect(tIndex).toBeGreaterThanOrEqual(0);
    expect(iIndex).toBeGreaterThan(tIndex);
    expect(args[tIndex + 1]).toBe(String(MAX_CLIP_DURATION_S));
  });

  it('applies single-pass dynaudnorm loudness normalization', () => {
    const afIndex = args.indexOf('-af');
    expect(afIndex).toBeGreaterThanOrEqual(0);
    expect(args[afIndex + 1]).toMatch(/^dynaudnorm=/);
  });

  it('encodes MP3 (bit-deterministic, unlike Ogg Vorbis — see the module doc comment)', () => {
    expect(args).toContain('libmp3lame');
  });

  it('drops any video/art stream and requests machine-parseable progress', () => {
    expect(args).toContain('-vn');
    expect(args[args.indexOf('-progress') + 1]).toBe('pipe:1');
  });

  // Load-bearing for the soundboard profile specifically: ffmpeg copies input
  // tags by default, which would put the SOURCE file's ID3 inside the
  // content-hashed output — same audio, different hash, per tagging.
  it('strips source metadata, keeping the hash a function of the audio alone', () => {
    expect(args[args.indexOf('-map_metadata') + 1]).toBe('-1');
  });

  // The other half of the same property: ffmpeg otherwise stamps its own
  // libavformat/libavcodec VERSION into the output, so every ffmpeg-static bump
  // would re-hash identical audio and split dedup across app versions.
  it('suppresses the encoder version stamp', () => {
    expect(args).toContain('-bitexact');
  });

  it('is a fixed-shape argv array (no shell interpolation surface)', () => {
    expect(args.every((a) => typeof a === 'string')).toBe(true);
  });
});

describe('buildTranscodeArgs — soundboard profile', () => {
  it('passes the exact input and output paths', () => {
    expect(soundboardArgs[soundboardArgs.indexOf('-i') + 1]).toBe('C:/in/airhorn.wav');
    expect(soundboardArgs.at(-1)).toBe('C:/out/abc123.mp3');
  });

  it('downmixes to mono at 96kbps — clips are cached decoded AND pulled by every peer', () => {
    expect(soundboardArgs[soundboardArgs.indexOf('-ac') + 1]).toBe('1');
    expect(soundboardArgs[soundboardArgs.indexOf('-b:a') + 1]).toBe('96k');
  });

  it('downmixes AFTER the filtergraph, so dynaudnorm still sees both source channels', () => {
    expect(soundboardArgs.indexOf('-ac')).toBeGreaterThan(soundboardArgs.indexOf('-af'));
  });
});

describe('buildTranscodeArgs — sfx profile', () => {
  it('passes the exact input and output paths', () => {
    expect(sfxArgs[sfxArgs.indexOf('-i') + 1]).toBe('C:/in/beep.wav');
    expect(sfxArgs.at(-1)).toBe('C:/out/join.mp3');
  });

  // Cues are local-only: never synced, never content-hashed, at most a handful
  // of them. None of the soundboard's reasons to downmix apply, so the user's
  // chosen audio is kept as-is.
  it('encodes at 192kbps, higher than the soundboard profile', () => {
    expect(sfxArgs[sfxArgs.indexOf('-b:a') + 1]).toBe('192k');
  });

  it('omits -ac entirely, PRESERVING the source layout rather than forcing stereo', () => {
    expect(sfxArgs).not.toContain('-ac');
  });
});
