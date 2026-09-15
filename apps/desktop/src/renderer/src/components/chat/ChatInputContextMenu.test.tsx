// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ChatInputContextMenu } from './ChatInputContextMenu';

afterEach(cleanup);

const baseProps = {
  menu: { x: 10, y: 20, hasSelection: false },
  onCut: vi.fn(),
  onCopy: vi.fn(),
  onPaste: vi.fn(),
  onClose: vi.fn(),
};

const labels = (c: HTMLElement): string[] =>
  Array.from(c.querySelectorAll('.menu-item')).map((b) => b.textContent?.trim() ?? '');

const itemNamed = (c: HTMLElement, text: string): HTMLButtonElement =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
    b.textContent?.includes(text),
  )!;

describe('ChatInputContextMenu', () => {
  it('renders Cut, Copy, Paste items with their shortcuts', () => {
    const { container } = render(<ChatInputContextMenu {...baseProps} />);
    const shortcuts = Array.from(container.querySelectorAll('.menu-item__shortcut')).map(
      (s) => s.textContent,
    );
    expect(labels(container)).toEqual(['CutCtrl+X', 'CopyCtrl+C', 'PasteCtrl+V']);
    expect(shortcuts).toEqual(['Ctrl+X', 'Ctrl+C', 'Ctrl+V']);
  });

  it('disables Cut and Copy when there is no text selection', () => {
    const { container } = render(<ChatInputContextMenu {...baseProps} />);
    expect(itemNamed(container, 'Cut').disabled).toBe(true);
    expect(itemNamed(container, 'Copy').disabled).toBe(true);
    expect(itemNamed(container, 'Paste').disabled).toBe(false);
  });

  it('enables Cut and Copy when hasSelection is true', () => {
    const { container } = render(
      <ChatInputContextMenu {...baseProps} menu={{ x: 10, y: 20, hasSelection: true }} />,
    );
    expect(itemNamed(container, 'Cut').disabled).toBe(false);
    expect(itemNamed(container, 'Copy').disabled).toBe(false);
    expect(itemNamed(container, 'Paste').disabled).toBe(false);
  });

  it('fires callbacks and closes on item click', () => {
    const onCut = vi.fn();
    const onCopy = vi.fn();
    const onPaste = vi.fn();
    const onClose = vi.fn();

    const { container } = render(
      <ChatInputContextMenu
        {...baseProps}
        menu={{ x: 10, y: 20, hasSelection: true }}
        onCut={onCut}
        onCopy={onCopy}
        onPaste={onPaste}
        onClose={onClose}
      />,
    );

    fireEvent.click(itemNamed(container, 'Cut'));
    expect(onCut).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();

    onClose.mockClear();
    fireEvent.click(itemNamed(container, 'Copy'));
    expect(onCopy).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();

    onClose.mockClear();
    fireEvent.click(itemNamed(container, 'Paste'));
    expect(onPaste).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
