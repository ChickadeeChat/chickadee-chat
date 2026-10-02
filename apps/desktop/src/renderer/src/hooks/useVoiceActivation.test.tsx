// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMicLevel, setMicAnalyser } from '../lib/micLevel';
import { writeSettings } from '../lib/settings';
import { useVoiceActivation } from './useVoiceActivation';

/**
 * The VAD gate's own timing, over a stub analyser whose level each test picks.
 * Everything here is a delta measured inside the ~20 ms loop, so fake timers
 * have to cover `performance` too or every delta reads as zero.
 *
 * ATTACK_MS and HYSTERESIS are module-private on purpose;
 * these tests describe what they produce rather than restating their values.
 */

const TICK = 20;
const THRESHOLD = 0.25;
/** Comfortably above the open threshold. */
const LOUD = 0.5;
/** Between the close threshold (0.7x) and the open one: holds a gate open, opens none. */
const MID = 0.2;
const RELEASE_MS = 100;

function stubAnalyser() {
  let level = 0;
  const node = {
    fftSize: 8,
    getByteTimeDomainData: (out: Uint8Array) => out.fill(Math.round(128 + level * 128)),
  } as unknown as AnalyserNode;
  return { node, speak: (rms: number) => { level = rms; } };
}

function setup(releaseMs = RELEASE_MS) {
  const { node, speak } = stubAnalyser();
  /** Every edge the gate reports, in order. */
  const edges: boolean[] = [];
  const onChange = (on: boolean): void => void edges.push(on);
  writeSettings({ vadThreshold: THRESHOLD, vadReleaseMs: releaseMs });
  setMicAnalyser(node);

  const view = renderHook(
    (props: { active: boolean }) =>
      useVoiceActivation({
        active: props.active,
        onVoiceChange: onChange,
      }),
    { initialProps: { active: true } },
  );

  const run = (ms: number): void => {
    vi.advanceTimersByTime(ms);
  };
  /** Open the gate and drop the edges it took to get there. */
  const open = (): void => {
    speak(LOUD);
    run(TICK * 3);
    edges.length = 0;
  };
  return { view, edges, speak, run, open };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] });
});

afterEach(() => {
  resetMicLevel();
  vi.useRealTimers();
});

describe('opening', () => {
  it('starts closed', () => {
    const { edges } = setup();
    expect(edges).toEqual([false]);
  });

  // The attack window is what rejects a click or a knock: one loud sample is
  // not speech, and opening on it would transmit the noise that caused it.
  it('does not open on a single loud tick', () => {
    const { edges, speak, run } = setup();
    speak(LOUD);
    run(TICK);
    speak(0);
    run(TICK * 3);
    expect(edges).toEqual([false]);
  });

  it('opens once the level holds above the threshold', () => {
    const { edges, speak, run } = setup();
    speak(LOUD);
    run(TICK * 3);
    expect(edges).toEqual([false, true]);
  });

  it('never opens on a level between the close and open thresholds', () => {
    const { edges, speak, run } = setup();
    speak(MID);
    run(TICK * 20);
    expect(edges).toEqual([false]);
  });
});

describe('closing', () => {
  // Hysteresis: the gate closes at a LOWER level than it opens at, so a voice
  // trailing off does not chatter the gate against the line it opened on.
  it('stays open on a level that could not have opened it', () => {
    const { edges, speak, run, open } = setup();
    open();
    speak(MID);
    run(TICK * 20);
    expect(edges).toEqual([]);
  });

  it('holds open through a shorter quiet than the release, then closes', () => {
    const { edges, speak, run, open } = setup();
    open();
    speak(0);
    run(RELEASE_MS - TICK * 2);
    expect(edges).toEqual([]);

    run(RELEASE_MS);
    expect(edges).toEqual([false]);
  });

  it('lets a blip of speech inside the release window cancel the close', () => {
    const { edges, speak, run, open } = setup();
    open();
    speak(0);
    run(RELEASE_MS - TICK * 2);
    speak(LOUD);
    run(TICK);
    speak(0);
    run(RELEASE_MS - TICK * 2);
    expect(edges).toEqual([]);

    run(RELEASE_MS);
    expect(edges).toEqual([false]);
  });
});

describe('the loop', () => {
  // The tunables are read every tick, so a threshold drag in Settings retunes
  // the gate in place. Restarting the effect would re-report a closed gate.
  it('takes a new threshold without restarting', () => {
    const { edges, speak, run } = setup();
    speak(MID);
    run(TICK * 3);
    expect(edges).toEqual([false]);

    writeSettings({ vadThreshold: 0.1 });
    run(TICK * 3);
    expect(edges).toEqual([false, true]);
  });

  it('stops reporting once it goes inactive', () => {
    const { view, edges, speak, run, open } = setup();
    open();
    view.rerender({ active: false });
    speak(0);
    run(RELEASE_MS * 5);
    expect(edges).toEqual([]);
  });
});
