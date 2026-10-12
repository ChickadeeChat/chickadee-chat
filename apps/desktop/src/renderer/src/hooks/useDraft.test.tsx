// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useDraft, type DraftOptions } from './useDraft';

afterEach(cleanup);

function Field({ value, commit, opts }: { value: string; commit: (t: string) => void; opts?: DraftOptions }): React.JSX.Element {
  const d = useDraft(value, commit, opts);
  return (
    <>
      <input aria-label="field" {...d.inputProps} />
      {d.error && <p>{d.error}</p>}
    </>
  );
}

const setup = (opts?: DraftOptions, value = 'old') => {
  const commit = vi.fn();
  const view = render(<Field value={value} commit={commit} opts={opts} />);
  const input = screen.getByLabelText('field') as HTMLInputElement;
  const focus = (): void => void act(() => input.focus());
  const type = (v: string): void => void fireEvent.change(input, { target: { value: v } });
  return { commit, input, focus, type, rerender: (v: string) => view.rerender(<Field value={v} commit={commit} opts={opts} />) };
};

describe('useDraft', () => {
  it('follows the value until the first keystroke, then keeps the draft', () => {
    const { input, type, rerender } = setup();
    rerender('renamed');
    expect(input.value).toBe('renamed');
    type('mine');
    rerender('renamed again');
    expect(input.value).toBe('mine');
  });

  it('commits the trimmed draft once on Enter, and on blur', () => {
    const { commit, input, focus, type } = setup();
    focus();
    type('  new ');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith('new');

    type('other');
    fireEvent.blur(input);
    expect(commit).toHaveBeenLastCalledWith('other');
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it('commits nothing for an unchanged draft or a blur with no keystrokes', () => {
    const { commit, input, type } = setup();
    type(' old ');
    fireEvent.blur(input);
    fireEvent.blur(input);
    expect(commit).not.toHaveBeenCalled();
  });

  it('reverts an empty draft, or commits it when empty is allowed', () => {
    const a = setup();
    a.type('   ');
    fireEvent.blur(a.input);
    expect(a.input.value).toBe('old');
    expect(a.commit).not.toHaveBeenCalled();
    cleanup();

    const b = setup({ allowEmpty: true });
    b.type('');
    fireEvent.blur(b.input);
    expect(b.commit).toHaveBeenCalledWith('');
  });

  it('keeps a refused draft under its message and commits once it is fixed', () => {
    const { commit, input, type } = setup({ validate: (t) => (t.startsWith('x') ? 'no x' : null) });
    type('xyz');
    fireEvent.blur(input);
    expect(screen.getByText('no x')).toBeTruthy();
    expect(input.value).toBe('xyz');
    expect(commit).not.toHaveBeenCalled();

    type('ok');
    expect(screen.queryByText('no x')).toBeNull();
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledWith('ok');
    expect(screen.queryByText('no x')).toBeNull();
  });

  it('reverts on Escape, clears a message, and keeps the key from the window', () => {
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    const { commit, input, focus, type } = setup({ validate: () => 'bad' });
    focus();
    type('abc');
    fireEvent.blur(input);
    expect(screen.getByText('bad')).toBeTruthy();

    focus();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('old');
    expect(screen.queryByText('bad')).toBeNull();
    expect(commit).not.toHaveBeenCalled();
    expect(onWindowKey).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onWindowKey);
  });

  it('formats every keystroke', () => {
    const { input, type } = setup({ format: (r) => r.toUpperCase() });
    type('abc');
    expect(input.value).toBe('ABC');
  });

  it('settles after a commit, after Escape, and after a blur with no keystrokes', () => {
    const onSettle = vi.fn();
    const { input, focus, type } = setup({ onSettle });
    type('new');
    fireEvent.blur(input);
    expect(onSettle).toHaveBeenCalledTimes(1);

    focus();
    type('again');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onSettle).toHaveBeenCalledTimes(2);

    fireEvent.blur(input);
    expect(onSettle).toHaveBeenCalledTimes(3);
  });
});
