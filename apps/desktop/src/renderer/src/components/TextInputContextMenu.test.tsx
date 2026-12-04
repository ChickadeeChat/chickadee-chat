// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { TextInputContextMenu } from './TextInputContextMenu';

afterEach(cleanup);

const baseProps = {
  menu: { x: 10, y: 20, canCut: false, canCopy: false, canPaste: true, misspelled: '', suggestions: [] },
  onAction: vi.fn(),
  onClose: vi.fn(),
};

const labels = (c: HTMLElement): string[] =>
  Array.from(c.querySelectorAll('.menu-item')).map((b) => b.textContent?.trim() ?? '');

const itemNamed = (c: HTMLElement, text: string): HTMLButtonElement =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
    b.textContent?.includes(text),
  )!;

describe('TextInputContextMenu', () => {
  it('renders Cut, Copy, Paste items with their shortcuts', () => {
    const { container } = render(<TextInputContextMenu {...baseProps} />);
    const shortcuts = Array.from(container.querySelectorAll('.menu-item__shortcut')).map(
      (s) => s.textContent,
    );
    expect(labels(container)).toEqual(['CutCtrl+X', 'CopyCtrl+C', 'PasteCtrl+V']);
    expect(shortcuts).toEqual(['Ctrl+X', 'Ctrl+C', 'Ctrl+V']);
  });

  it('disables Cut and Copy when there is no text selection', () => {
    const { container } = render(<TextInputContextMenu {...baseProps} />);
    expect(itemNamed(container, 'Cut').disabled).toBe(true);
    expect(itemNamed(container, 'Copy').disabled).toBe(true);
    expect(itemNamed(container, 'Paste').disabled).toBe(false);
  });

  it('enables Cut and Copy when they are allowed', () => {
    const { container } = render(
      <TextInputContextMenu {...baseProps} menu={{ ...baseProps.menu, canCut: true, canCopy: true, canPaste: true }} />,
    );
    expect(itemNamed(container, 'Cut').disabled).toBe(false);
    expect(itemNamed(container, 'Copy').disabled).toBe(false);
    expect(itemNamed(container, 'Paste').disabled).toBe(false);
  });

  it('disables Paste when canPaste is false', () => {
    const { container } = render(
      <TextInputContextMenu {...baseProps} menu={{ ...baseProps.menu, canCut: false, canCopy: true, canPaste: false }} />,
    );
    expect(itemNamed(container, 'Paste').disabled).toBe(true);
    expect(itemNamed(container, 'Copy').disabled).toBe(false);
  });

  it('fires callbacks and closes on item click', () => {
    const onAction = vi.fn();
    const onClose = vi.fn();

    const { container } = render(
      <TextInputContextMenu
        {...baseProps}
        menu={{ ...baseProps.menu, canCut: true, canCopy: true, canPaste: true }}
        onAction={onAction}
        onClose={onClose}
      />,
    );

    fireEvent.click(itemNamed(container, 'Cut'));
    expect(onAction).toHaveBeenLastCalledWith('cut');
    expect(onClose).toHaveBeenCalledOnce();

    onClose.mockClear();
    fireEvent.click(itemNamed(container, 'Copy'));
    expect(onAction).toHaveBeenLastCalledWith('copy');
    expect(onClose).toHaveBeenCalledOnce();

    onClose.mockClear();
    fireEvent.click(itemNamed(container, 'Paste'));
    expect(onAction).toHaveBeenLastCalledWith('paste');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('puts the suggestions and Add to dictionary above a divider, only for a misspelling', () => {
    const onAction = vi.fn();
    const { container, rerender } = render(
      <TextInputContextMenu {...baseProps} menu={{ ...baseProps.menu, suggestions: ['hello'] }} onAction={onAction} />,
    );
    expect(labels(container)).toEqual(['CutCtrl+X', 'CopyCtrl+C', 'PasteCtrl+V']);

    rerender(
      <TextInputContextMenu
        {...baseProps}
        menu={{ ...baseProps.menu, misspelled: 'helo', suggestions: ['hello', 'help'] }}
        onAction={onAction}
      />,
    );
    expect(labels(container)).toEqual(['hello', 'help', 'Add to dictionary', 'CutCtrl+X', 'CopyCtrl+C', 'PasteCtrl+V']);
    expect(container.querySelector('.menu-item + hr.menu-divider + .menu-item')?.textContent).toContain('Cut');

    fireEvent.click(itemNamed(container, 'help'));
    expect(onAction).toHaveBeenLastCalledWith('replace-misspelling', 'help');
    fireEvent.click(itemNamed(container, 'Add to dictionary'));
    expect(onAction).toHaveBeenLastCalledWith('add-to-dictionary', 'helo');
  });
});
