import { describe, expect, it } from 'vitest';
import { STICK_THRESHOLD_PX, decideScroll, isAtBottom } from './chatScroll';

describe('isAtBottom', () => {
  it('is true at the exact bottom', () => {
    expect(isAtBottom({ scrollTop: 400, scrollHeight: 1000, clientHeight: 600 })).toBe(true);
  });

  it('is true just inside the threshold and false just outside it', () => {
    const at = (scrollTop: number): boolean =>
      isAtBottom({ scrollTop, scrollHeight: 1000, clientHeight: 600 });
    expect(at(400 - STICK_THRESHOLD_PX)).toBe(true);
    expect(at(400 - STICK_THRESHOLD_PX - 1)).toBe(false);
  });

  it('is true when the content is shorter than the viewport', () => {
    expect(isAtBottom({ scrollTop: 0, scrollHeight: 200, clientHeight: 600 })).toBe(true);
  });

  it('treats an unlaid-out (zero-height) viewport as at-bottom', () => {
    // Otherwise a panel measured before layout starts life "scrolled up" and
    // never sticks to new messages.
    expect(isAtBottom({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 })).toBe(true);
  });

  it('honors a custom threshold', () => {
    const m = { scrollTop: 300, scrollHeight: 1000, clientHeight: 600 };
    expect(isAtBottom(m, 100)).toBe(true);
    expect(isAtBottom(m, 50)).toBe(false);
  });
});

describe('decideScroll', () => {
  const base = { wasAtBottom: true, hasSelection: false, appended: 1, isSelfMessage: false };

  it('sticks when at the bottom with no selection', () => {
    expect(decideScroll(base)).toEqual({ scroll: true, unreadDelta: 0 });
  });

  it('does not scroll out from under a selection', () => {
    // The whole reason drag-selection was impossible in this panel before.
    expect(decideScroll({ ...base, hasSelection: true })).toEqual({ scroll: false, unreadDelta: 1 });
  });

  it('counts toward the jump pill when scrolled up', () => {
    expect(decideScroll({ ...base, wasAtBottom: false, appended: 3 })).toEqual({
      scroll: false,
      unreadDelta: 3,
    });
  });

  it('always scrolls for your own message, overriding history and selection', () => {
    expect(decideScroll({ ...base, isSelfMessage: true, wasAtBottom: false })).toEqual({
      scroll: true,
      unreadDelta: 0,
    });
    expect(decideScroll({ ...base, isSelfMessage: true, hasSelection: true })).toEqual({
      scroll: true,
      unreadDelta: 0,
    });
  });

  it('does nothing when nothing was appended', () => {
    expect(decideScroll({ ...base, appended: 0 })).toEqual({ scroll: false, unreadDelta: 0 });
    expect(decideScroll({ ...base, appended: 0, wasAtBottom: false })).toEqual({
      scroll: false,
      unreadDelta: 0,
    });
  });
});
