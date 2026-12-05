// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { TextInputMenuHost } from './TextInputMenuHost';

const edit = vi.fn(() => Promise.resolve());
let mainContextMenu: ((misspelled: string, suggestions: string[]) => void) | null = null;

beforeEach(() => {
  edit.mockClear();
  (window as unknown as { chickadee: unknown }).chickadee = {
    edit,
    platform: 'win32',
    onContextMenu: (l: typeof mainContextMenu) => {
      mainContextMenu = l;
      return () => (mainContextMenu = null);
    },
  };
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

function mount(html: string): { host: HTMLElement; field: HTMLInputElement } {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  render(<TextInputMenuHost />);
  return { host, field: host.querySelector('input,textarea') as HTMLInputElement };
}

/** The DOM event, then main's context-menu event, which follows only an unprevented one. */
function rightClick(el: Element, misspelled = '', suggestions: string[] = []): void {
  if (fireEvent.contextMenu(el)) act(() => mainContextMenu?.(misspelled, suggestions));
}

const item = (text: string): HTMLButtonElement =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
    b.textContent?.includes(text),
  )!;

describe('TextInputMenuHost', () => {
  it('opens on a text input', () => {
    const { field } = mount('<input type="text" value="hello" />');
    rightClick(field);
    expect(document.querySelectorAll('.menu-item')).toHaveLength(3);
  });

  it('opens on a textarea', () => {
    const { field } = mount('<textarea></textarea>');
    rightClick(field);
    expect(document.querySelectorAll('.menu-item')).toHaveLength(3);
  });

  it('ignores a checkbox and a disabled input', () => {
    const { host } = mount('<input type="checkbox" /><input type="text" disabled />');
    for (const el of Array.from(host.querySelectorAll('input'))) rightClick(el);
    expect(document.querySelector('.menu-item')).toBeNull();
  });

  it('yields to a handler that already prevented default', () => {
    const { host, field } = mount('<div id="own"><input type="text" /></div>');
    host.querySelector('#own')!.addEventListener('contextmenu', (e) => e.preventDefault());
    rightClick(field);
    expect(document.querySelector('.menu-item')).toBeNull();
  });

  it('enables only Copy on a readonly input with a selection', () => {
    const { field } = mount('<input type="text" value="hello" readonly />');
    field.setSelectionRange(0, 3);
    rightClick(field);
    expect(item('Cut').disabled).toBe(true);
    expect(item('Copy').disabled).toBe(false);
    expect(item('Paste').disabled).toBe(true);
  });

  it('disables Cut and Copy without a selection, and always on a password', () => {
    const { host, field } = mount('<input type="text" value="hello" /><input type="password" value="x" />');
    rightClick(field);
    expect(item('Cut').disabled).toBe(true);
    expect(item('Paste').disabled).toBe(false);
    rightClick(host.querySelector('input[type=password]')!);
    const pw = host.querySelector<HTMLInputElement>('input[type=password]')!;
    pw.setSelectionRange(0, 1);
    rightClick(pw);
    expect(item('Copy').disabled).toBe(true);
  });

  it('keeps the input focused and calls edit on Paste', () => {
    const { field } = mount('<input type="text" value="hello" />');
    rightClick(field);
    fireEvent.click(item('Paste'));
    expect(edit).toHaveBeenCalledWith('paste', undefined);
    expect(document.activeElement).toBe(field);
    expect(document.querySelector('.menu-item')).toBeNull();
  });

  it('offers the suggestions main sends and replaces the word with one', () => {
    const { field } = mount('<textarea>I like helo</textarea>');
    rightClick(field, 'helo', ['hello', 'help']);
    expect(document.querySelectorAll('.menu-item')).toHaveLength(6);
    fireEvent.click(item('hello'));
    expect(edit).toHaveBeenCalledWith('replace-misspelling', 'hello');
    expect(document.activeElement).toBe(field);
  });

  it('restores the word Chromium selects after the DOM event, so a replace has a range to act on', () => {
    const { field } = mount('<textarea>I like helo</textarea>');
    field.setSelectionRange(9, 9);
    fireEvent.contextMenu(field);
    field.setSelectionRange(7, 11);
    act(() => mainContextMenu?.('helo', ['hello']));
    fireEvent.click(item('hello'));
    expect([field.selectionStart, field.selectionEnd]).toEqual([7, 11]);
  });

  it('closes on Escape and refocuses the input', () => {
    const { field } = mount('<input type="text" value="hello" />');
    rightClick(field);
    fireEvent.keyDown(document.querySelector('.ctx-menu')!, { key: 'Escape' });
    expect(document.querySelector('.menu-item')).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(edit).not.toHaveBeenCalled();
  });
});
