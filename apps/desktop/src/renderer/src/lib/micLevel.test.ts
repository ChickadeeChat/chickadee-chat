import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readMicAnalyser, resetMicLevel, setMicAnalyser, subscribeMicLevel } from './micLevel';

const TICK = 20;

function stub(level: number, fftSize = 8) {
  const getByteTimeDomainData = vi.fn((out: Uint8Array) => out.fill(Math.round(128 + level * 128)));
  return { node: { fftSize, getByteTimeDomainData } as unknown as AnalyserNode, getByteTimeDomainData };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  resetMicLevel();
  vi.useRealTimers();
});

describe('the mic level loop', () => {
  it('reads once per tick for every subscriber, and they all get the same level', () => {
    const { node, getByteTimeDomainData } = stub(0.5);
    setMicAnalyser(node);
    const a = vi.fn();
    const b = vi.fn();
    subscribeMicLevel(a);
    subscribeMicLevel(b);

    vi.advanceTimersByTime(TICK * 3);
    expect(getByteTimeDomainData).toHaveBeenCalledTimes(3);
    expect(a).toHaveBeenCalledTimes(3);
    expect(b.mock.calls).toEqual(a.mock.calls);
    expect(a.mock.calls[0][0]).toBeCloseTo(0.5, 2);
  });

  it('runs no interval with no listener or with no analyser', () => {
    const { node } = stub(0.5);
    setMicAnalyser(node);
    expect(vi.getTimerCount()).toBe(0);

    setMicAnalyser(null);
    const unsubscribe = subscribeMicLevel(vi.fn());
    expect(vi.getTimerCount()).toBe(0);

    setMicAnalyser(node);
    expect(vi.getTimerCount()).toBe(1);
    setMicAnalyser(null);
    expect(vi.getTimerCount()).toBe(0);
    unsubscribe();
  });

  it('follows a swap to the new node, sized from its fftSize', () => {
    const first = stub(0.1, 8);
    const second = stub(0.5, 16);
    setMicAnalyser(first.node);
    const listener = vi.fn();
    subscribeMicLevel(listener);
    vi.advanceTimersByTime(TICK);

    setMicAnalyser(second.node);
    expect(readMicAnalyser()).toBe(second.node);
    vi.advanceTimersByTime(TICK);
    expect(first.getByteTimeDomainData).toHaveBeenCalledTimes(1);
    expect(second.getByteTimeDomainData).toHaveBeenCalledTimes(1);
    expect((second.getByteTimeDomainData.mock.calls[0][0] as Uint8Array).length).toBe(16);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('stops when the last subscriber leaves', () => {
    const { node } = stub(0.5);
    setMicAnalyser(node);
    const off1 = subscribeMicLevel(vi.fn());
    const off2 = subscribeMicLevel(vi.fn());
    off1();
    expect(vi.getTimerCount()).toBe(1);
    off2();
    expect(vi.getTimerCount()).toBe(0);
  });
});
