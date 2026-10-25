// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { ReactionPopover } from './ReactionPopover';

afterEach(cleanup);

const anchorRect = { top: 100, bottom: 120, left: 10, width: 20 } as DOMRect;
// The popovers portal to the body.
const field = (): HTMLInputElement | null => document.querySelector('.search-field__input');

describe.each([
  { name: 'ReactionPopover', opener: '.reaction-pop__search-btn', show: (onClose: () => void) => <ReactionPopover onReact={vi.fn()} onClose={onClose} anchorRect={anchorRect} /> },
  { name: 'EmojiPickerPopover', opener: '.emoji-picker-pop__tab--search', show: (onClose: () => void) => <EmojiPickerPopover onSelectEmoji={vi.fn()} onClose={onClose} anchorRect={anchorRect} /> },
])('$name search', ({ opener, show }) => {
  it('focuses the field when opened', () => {
    render(show(vi.fn()));
    fireEvent.click(document.querySelector(opener)!);
    expect(document.activeElement).toBe(field());
  });

  it('closes on Escape and leaves the popover open', () => {
    const onClose = vi.fn();
    render(show(onClose));
    fireEvent.click(document.querySelector(opener)!);
    fireEvent.keyDown(field()!, { key: 'Escape' });
    expect(field()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on its clear button and forgets the query', () => {
    const onClose = vi.fn();
    render(show(onClose));
    fireEvent.click(document.querySelector(opener)!);
    fireEvent.change(field()!, { target: { value: 'smile' } });
    fireEvent.click(document.querySelector('.search-field__clear')!);
    expect(field()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector(opener)!);
    expect(field()!.value).toBe('');
  });
});
