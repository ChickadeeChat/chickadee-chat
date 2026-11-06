export interface TtsVoice {
    /** The OneCore voice token id; opaque, passed back to `synthesize`. */
    id: string;
    /** BCP-47, e.g. `en-GB`. */
    lang: string;
    gender: 'male' | 'female';
}
/** Every voice installed under Windows Settings > Speech, which Chromium's Web Speech cannot see. */
export declare function voices(): Promise<TtsVoice[]>;
/**
 * Speaks `text` to a RIFF WAV buffer. `voiceId` '' keeps the system default voice; `pitch` is
 * 0 to 2, 1 unchanged; `rate` is 0.5 to 6, 1 the voice's normal speed. Rejects on any engine failure.
 */
export declare function synthesize(text: string, voiceId: string, pitch: number, rate: number): Promise<Buffer>;
