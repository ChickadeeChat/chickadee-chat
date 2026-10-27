import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Info } from 'lucide-react';
import { readToasts, resetToasts, showToast, subscribeToasts } from './toasts';

const texts = () => readToasts().map((t) => t.text);

beforeEach(() => {
  vi.useFakeTimers();
  resetToasts();
});

afterEach(() => {
  resetToasts();
  vi.useRealTimers();
});

describe('toasts', () => {
  it('expires after 3000 ms by default', () => {
    showToast('a');
    vi.advanceTimersByTime(2999);
    expect(texts()).toEqual(['a']);
    vi.advanceTimersByTime(1);
    expect(texts()).toEqual([]);
  });

  it('honors a longer ms', () => {
    showToast('a', { ms: 4000 });
    vi.advanceTimersByTime(3999);
    expect(texts()).toEqual(['a']);
    vi.advanceTimersByTime(1);
    expect(texts()).toEqual([]);
  });

  it('restarts the clock on the same text without duplicating it', () => {
    showToast('a');
    showToast('b');
    vi.advanceTimersByTime(2000);
    showToast('a');
    expect(texts()).toEqual(['a', 'b']);
    vi.advanceTimersByTime(1000);
    expect(texts()).toEqual(['a']);
    vi.advanceTimersByTime(1999);
    expect(texts()).toEqual(['a']);
    vi.advanceTimersByTime(1);
    expect(texts()).toEqual([]);
  });

  it('drops the oldest past three, and its old timer removes nothing else', () => {
    showToast('a');
    vi.advanceTimersByTime(1000);
    showToast('b');
    showToast('c');
    showToast('d');
    expect(texts()).toEqual(['b', 'c', 'd']);
    vi.advanceTimersByTime(1000);
    showToast('a');
    expect(texts()).toEqual(['c', 'd', 'a']);
    vi.advanceTimersByTime(1000);
    expect(texts()).toEqual(['c', 'd', 'a']);
  });

  it('carries info', () => {
    showToast('a', { info: true });
    showToast('b');
    expect(readToasts()).toEqual([
      { text: 'a', info: true },
      { text: 'b', info: false },
    ]);
  });

  it('keeps an action, and run is callable', () => {
    const run = vi.fn();
    showToast('a', { action: { label: 'Go', icon: Info, run } });
    const toast = readToasts()[0]!;
    expect(toast.action?.label).toBe('Go');
    toast.action!.run();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('notifies listeners once per change', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToasts(listener);
    showToast('a');
    expect(listener).toHaveBeenCalledTimes(1);
    showToast('a');
    expect(listener).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    showToast('b');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
