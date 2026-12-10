// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdateCard } from './UpdateCard';
import { readOpenModal, resetModals } from '../lib/modals';

const noop = (): void => {};

afterEach(() => {
  cleanup();
  resetModals();
});

describe('UpdateCard', () => {
  it('shows the downloaded update with Restart & Update', () => {
    render(<UpdateCard version="1.0.0" releaseNotes={null} onInstall={noop} onDismiss={noop} />);

    expect(screen.getByText('Update ready · v1.0.0')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restart & Update' })).toBeTruthy();
  });

  it('offers Later, which keeps the update for the next quit', () => {
    const onDismiss = vi.fn();
    render(<UpdateCard version="1.0.0" releaseNotes={null} onInstall={noop} onDismiss={onDismiss} />);

    const later = screen.getByRole('button', { name: 'Later' });
    expect(later.getAttribute('title')).toBe('Later · installs when you quit');
    fireEvent.click(later);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('offers no See changes without release notes', () => {
    render(<UpdateCard version="1.0.0" releaseNotes={null} onInstall={noop} onDismiss={noop} />);

    expect(screen.queryByRole('button', { name: 'See changes' })).toBeNull();
  });

  it('links the notes in About instead of listing them', () => {
    const onDismiss = vi.fn();
    render(<UpdateCard version="1.0.0" releaseNotes={'## [1.0.0]\n\n- New thing'} onInstall={noop} onDismiss={onDismiss} />);

    expect(screen.queryByText('New thing')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'See changes' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(readOpenModal()).toEqual({ kind: 'about', tab: 'about', section: 'about-whats-new' });
  });
});
