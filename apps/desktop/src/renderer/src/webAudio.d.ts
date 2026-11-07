/** Render-quantum sizing (Chromium 153) and playback stats (146) ship in Chromium but are not in TS 7's lib.dom. */
declare global {
  interface AudioContextOptions {
    renderSizeHint?: number | 'default' | 'hardware';
  }
  interface BaseAudioContext {
    readonly renderQuantumSize: number;
  }
  interface AudioContext {
    /** Seconds, cumulative since the context started. */
    readonly playbackStats?: {
      underrunEvents: number;
      underrunDuration: number;
      totalDuration: number;
      averageLatency: number;
      maximumLatency: number;
    };
  }
}

export {};
