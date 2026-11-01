import { afterEach, describe, expect, it, vi } from 'vitest';

// main/diagnosticsLogic.ts's RENDERER_BATCH_MAX: parseRendererLines drops every line past it.
const MAIN_BATCH_MAX = 200;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('logForward', () => {
  it('keeps an error that follows a burst of info lines past main\'s batch cap, within the cap', async () => {
    const batches: string[][] = [];
    vi.stubGlobal('window', { chickadee: { log: (lines: string[]) => batches.push(lines) }, addEventListener: () => {} });
    const original = { info: console.info, error: console.error };
    console.info = () => {};
    console.error = () => {};
    try {
      // @ts-expect-error a side-effect script, not a module
      await import('./logForward');
      for (let i = 0; i < 250; i++) console.info(`[mesh] line ${i}`);
      console.error('[mesh] the line that matters');
    } finally {
      console.info = original.info;
      console.error = original.error;
    }
    expect(batches.every((b) => b.length <= MAIN_BATCH_MAX)).toBe(true);
    expect(batches.flat()).toContain('error [mesh] the line that matters');
  });
});
