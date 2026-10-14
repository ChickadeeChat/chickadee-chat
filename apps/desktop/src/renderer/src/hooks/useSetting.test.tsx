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
    writeSetting('chatFontSize', 13);
    writeSetting('normalizeVoices', true);
  });

  it('reads the current value and writes through', () => {
    const { current, root } = renderHook(() => useSetting('chatFontSize'));
    expect(current()[0]).toBe(13);

    act(() => current()[1](16));
    expect(current()[0]).toBe(16);
    expect(readSetting('chatFontSize')).toBe(16);

    act(() => root.unmount());
  });

  it('re-renders on an external write to the same key', () => {
    const { current, root } = renderHook(() => useSetting('chatFontSize'));
    act(() => writeSetting('chatFontSize', 18));
    expect(current()[0]).toBe(18);
    act(() => root.unmount());
  });

  it('picks up a write made through the legacy store accessors', () => {
    // Both paths funnel through persist(), which is what keeps the two halves
    // consistent while tabs are migrated one at a time.
    const { current, root } = renderHook(() => useSetting('chatPanelWidth'));
    expect(current()[0]).toBe(280);
    act(() => store.setChatPanelWidth(320));
    expect(current()[0]).toBe(320);
    act(() => root.unmount());
  });

  it('does not re-render for a write to an unrelated key', () => {
    let renders = 0;
    const { root } = renderHook(() => {
      renders += 1;
      return useSetting('chatFontSize');
    });
    const before = renders;
    act(() => writeSetting('normalizeVoices', false));
    expect(renders).toBe(before);
    act(() => root.unmount());
  });

  it('a selector re-renders only when its slice changes', () => {
    writeSetting('peerVolumes', { a: 0.5, b: 1 });
    let renders = 0;
    const { current, root } = renderHook(() => {
      renders += 1;
      return useSetting('peerVolumes', (m) => m.a ?? 1);
    });
    expect(current()[0]).toBe(0.5);
    const before = renders;

    act(() => writeSetting('peerVolumes', { a: 0.5, b: 0.2 }));
    expect(renders).toBe(before);

    act(() => writeSetting('peerVolumes', { a: 0.8, b: 0.2 }));
    expect(current()[0]).toBe(0.8);
    expect(renders).toBe(before + 1);
    act(() => root.unmount());
    writeSetting('peerVolumes', {});
  });

  it('stops listening after unmount', () => {
    const { root } = renderHook(() => useSetting('chatFontSize'));
    act(() => root.unmount());
    // Would throw if the store still notified a torn-down root.
    expect(() => writeSetting('chatFontSize', 20)).not.toThrow();
  });
});
