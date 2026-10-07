// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatScroll, type ChatScroll } from './useChatScroll';

let resized: (() => void) | null = null;
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        resized = cb;
      }
      observe(): void {}
      disconnect(): void {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resized = null;
});

let scroll: ChatScroll;
function Log(): React.JSX.Element {
  scroll = useChatScroll(['m1', 'm2'], false, 'room');
  return <div ref={scroll.scrollRef} onScroll={scroll.onScroll} />;
}

/** jsdom lays nothing out, so the box's geometry is set by hand. */
function setBox(el: HTMLElement, box: { clientHeight: number; scrollHeight: number; scrollTop: number }): void {
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: box.clientHeight });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: box.scrollHeight });
  el.scrollTop = box.scrollTop;
}

describe('useChatScroll: the log resizing', () => {
  it('stays pinned when a narrower panel rewraps the lines at the same height', () => {
    const { container } = render(<Log />);
    const el = container.firstChild as HTMLElement;
    setBox(el, { clientHeight: 300, scrollHeight: 1000, scrollTop: 700 });
    act(() => resized!());
    setBox(el, { clientHeight: 300, scrollHeight: 1200, scrollTop: 700 });
    act(() => resized!());
    expect(el.scrollTop).toBe(1200);
  });

  it('stays pinned to the newest line when something docks above the composer', () => {
    const { container } = render(<Log />);
    const el = container.firstChild as HTMLElement;
    setBox(el, { clientHeight: 300, scrollHeight: 1000, scrollTop: 700 });
    act(() => resized!());
    setBox(el, { clientHeight: 260, scrollHeight: 1000, scrollTop: 700 });
    act(() => resized!());
    expect(el.scrollTop).toBe(1000);
  });

  it('leaves the reader where they are while scrolled up in history', () => {
    const { container } = render(<Log />);
    const el = container.firstChild as HTMLElement;
    setBox(el, { clientHeight: 300, scrollHeight: 1000, scrollTop: 700 });
    act(() => resized!());
    el.scrollTop = 200;
    act(() => el.dispatchEvent(new Event('scroll')));
    setBox(el, { clientHeight: 260, scrollHeight: 1000, scrollTop: 200 });
    act(() => resized!());
    expect(el.scrollTop).toBe(200);
  });

  it('ignores a scroll measured mid-resize, before the observer has seen the new size', () => {
    const { container } = render(<Log />);
    const el = container.firstChild as HTMLElement;
    setBox(el, { clientHeight: 300, scrollHeight: 1000, scrollTop: 700 });
    act(() => resized!());
    setBox(el, { clientHeight: 260, scrollHeight: 1100, scrollTop: 600 });
    act(() => el.dispatchEvent(new Event('scroll')));
    act(() => resized!());
    expect(el.scrollTop).toBe(1100);
  });
});
