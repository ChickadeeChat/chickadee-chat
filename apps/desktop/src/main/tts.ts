import { synthesize, voices } from '@chickadee/win-tts';
import { handleInvoke } from './ipcHandle';
import { sanitizeSynthesizeArgs } from './ttsLogic';

/** Read-aloud's engine: Windows OneCore voices, synthesized here and played by the renderer through its master bus. */
export function configureTts(): void {
  handleInvoke('chickadee:tts-voices', () =>
    voices().catch((err: unknown) => {
      console.warn('[tts] listing voices failed', err);
      return [];
    }),
  );
  handleInvoke('chickadee:tts-synthesize', async (_e, text: unknown, voiceId: unknown, pitch: unknown, rate: unknown) => {
    const args = sanitizeSynthesizeArgs(text, voiceId, pitch, rate);
    if (!args) return null;
    try {
      return await synthesize(...args);
    } catch (err) {
      console.warn('[tts] synthesis failed', err);
      return null;
    }
  });
}
