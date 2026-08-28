// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSetting } from './useSetting';
import { readSetting, store, writeSetting } from '../lib/settings';

function renderHook<T>(use: () => T): { current: () => T; root: Root } {
  let latest: T;
  function Probe(): null {
    latest = use();
    return null;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<Probe />));
  return { current: () => latest, root };
}

describe('useSetting', () => {
  beforeEach(() => {
    writeSetting('chatFontScale', 1);
    writeSetting('normalizeVoices', true);
  });

  it('reads the current value and writes through', () => {
    const { current, root } = renderHook(() => useSetting('chatFontScale'));
    expect(current()[0]).toBe(1);

    act(() => current()[1](1.5));
    expect(current()[0]).toBe(1.5);
    expect(readSetting('chatFontScale')).toBe(1.5);

    act(() => root.unmount());
  });

  it('re-renders on an external write to the same key', () => {
    const { current, root } = renderHook(() => useSetting('chatFontScale'));
    act(() => writeSetting('chatFontScale', 1.75));
    expect(current()[0]).toBe(1.75);
    act(() => root.unmount());
  });

  it('picks up a write made through the legacy store accessors', () => {
    // Both paths funnel through persist(), which is what keeps the two halves
    // consistent while tabs are migrated one at a time.
    const { current, root } = renderHook(() => useSetting('normalizeVoices'));
    expect(current()[0]).toBe(true);
    act(() => store.setNormalizeVoices(false));
    expect(current()[0]).toBe(false);
    act(() => root.unmount());
  });

  it('does not re-render for a write to an unrelated key', () => {
    let renders = 0;
    const { root } = renderHook(() => {
      renders += 1;
      return useSetting('chatFontScale');
    });
    const before = renders;
    act(() => writeSetting('normalizeVoices', false));
    expect(renders).toBe(before);
    act(() => root.unmount());
  });

  it('stops listening after unmount', () => {
    const { root } = renderHook(() => useSetting('chatFontScale'));
    act(() => root.unmount());
    // Would throw if the store still notified a torn-down root.
    expect(() => writeSetting('chatFontScale', 2)).not.toThrow();
  });
});
