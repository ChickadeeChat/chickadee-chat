import { describe, expect, it } from 'vitest';
import { CRASH_LOOP_MS, rendererRecovery } from './rendererRecoveryLogic';

const NOW = 1_000_000;

describe('rendererRecovery', () => {
  it.each(['crashed', 'killed', 'oom', 'abnormal-exit', 'launch-failed', 'integrity-failure', 'memory-eviction'] as const)(
    'reloads a renderer gone by %s when no reload is recent',
    (reason) => {
      expect(rendererRecovery(reason, NOW, null)).toBe('reload');
    },
  );

  it('reloads again once the last recovery is over a minute old', () => {
    expect(rendererRecovery('crashed', NOW, NOW - CRASH_LOOP_MS)).toBe('reload');
  });

  // A reload that crashes again at once would otherwise reload forever.
  it('asks when the renderer dies within a minute of the last recovery', () => {
    expect(rendererRecovery('crashed', NOW, NOW - CRASH_LOOP_MS + 1)).toBe('ask');
    expect(rendererRecovery('launch-failed', NOW, NOW - 500)).toBe('ask');
  });

  it('leaves a clean exit alone', () => {
    expect(rendererRecovery('clean-exit', NOW, null)).toBe('none');
    expect(rendererRecovery('clean-exit', NOW, NOW - 500)).toBe('none');
  });
});
