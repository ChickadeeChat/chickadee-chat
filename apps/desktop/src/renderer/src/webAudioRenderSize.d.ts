/** Render-quantum sizing ships in Chromium 153 but is not in TS 7's lib.dom. */
declare global {
  interface AudioContextOptions {
    renderSizeHint?: number | 'default' | 'hardware';
  }
  interface BaseAudioContext {
    readonly renderQuantumSize: number;
  }
}

export {};
