import path from 'node:path';

export interface TtsVoice {
  /** The OneCore voice token id; opaque, passed back to `synthesize`. */
  id: string;
  /** BCP-47, e.g. `en-GB`. */
  lang: string;
  gender: 'male' | 'female';
}

interface NativeBindings {
  voices(): Promise<TtsVoice[]>;
  synthesize(text: string, voiceId: string, pitch: number, rate: number): Promise<Buffer>;
}

// node-gyp-build has no published types; it's a plain CJS `(dir) => bindings` loader.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bindings = require('node-gyp-build') as (dir: string) => NativeBindings;
let native: NativeBindings | undefined;

/** Loaded on first use, never at import: a missing or quarantined binary must cost its feature, not the app's launch. */
function binding(): NativeBindings {
  return (native ??= bindings(path.join(__dirname, '..')));
}

/** Every voice installed under Windows Settings > Speech, which Chromium's Web Speech cannot see. */
export async function voices(): Promise<TtsVoice[]> {
  return binding().voices();
}

/**
 * Speaks `text` to a RIFF WAV buffer. `voiceId` '' keeps the system default voice; `pitch` is
 * 0 to 2, 1 unchanged; `rate` is 0.5 to 6, 1 the voice's normal speed. Rejects on any engine failure.
 */
export async function synthesize(text: string, voiceId: string, pitch: number, rate: number): Promise<Buffer> {
  return binding().synthesize(text, voiceId, pitch, rate);
}
