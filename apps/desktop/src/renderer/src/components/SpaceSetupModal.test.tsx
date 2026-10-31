// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SpaceSetupModal } from './SpaceSetupModal';
import { HOW_IT_WORKS } from './HowItWorks';

describe('SpaceSetupModal', () => {
  afterEach(cleanup);

  function clickNext(): void {
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  }

  it('walks name, how-it-works, then Create/Join and back', () => {
    render(<SpaceSetupModal needsName onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Birby'), { target: { value: 'Birby' } });
    clickNext();
    for (const { title } of HOW_IT_WORKS) expect(screen.getByText(title)).toBeDefined();
    expect(screen.getByText(/Hi, Birby\./)).toBeDefined();

    clickNext();
    expect(screen.getAllByRole('button', { name: 'Create Space' }).length).toBe(2);
    for (const { title } of HOW_IT_WORKS) expect(screen.queryByText(title)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    for (const { title } of HOW_IT_WORKS) expect(screen.getByText(title)).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByPlaceholderText('e.g. Birby')).toBeDefined();
  });

  it('cards open independently', () => {
    render(<SpaceSetupModal needsName onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Birby'), { target: { value: 'Birby' } });
    clickNext();
    const a = screen.getByText(HOW_IT_WORKS[0].title).closest('button')!;
    const b = screen.getByText(HOW_IT_WORKS[1].title).closest('button')!;
    fireEvent.click(a);
    expect(a.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(HOW_IT_WORKS[0].detail)).toBeDefined();
    fireEvent.click(b);
    expect(a.getAttribute('aria-expanded')).toBe('true');
    expect(b.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(a);
    expect(a.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(HOW_IT_WORKS[0].detail)).toBeNull();
  });

  it('opens straight on Create/Join without needsName', () => {
    const { container } = render(<SpaceSetupModal onSubmit={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Join Space' })).toBeDefined();
    for (const { title } of HOW_IT_WORKS) expect(screen.queryByText(title)).toBeNull();
    expect(container.querySelector('.welcome__steps')).toBeNull();
  });
});
