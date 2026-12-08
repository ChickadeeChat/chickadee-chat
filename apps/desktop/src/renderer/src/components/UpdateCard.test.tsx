// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdateCard } from './UpdateCard';

const noop = (): void => {};

afterEach(cleanup);

describe('UpdateCard', () => {
  it.each(['available', 'downloading'] as const)('renders nothing while %s', (status) => {
    const { container } = render(<UpdateCard status={status} version="1.0.0" releaseNotes={null} onInstall={noop} onDismiss={noop} />);

    expect(container.innerHTML).toBe('');
  });

  it('shows the downloaded update with Restart & Update', () => {
    render(<UpdateCard status="downloaded" version="1.0.0" releaseNotes={null} onInstall={noop} onDismiss={noop} />);

    expect(screen.getByText('Update ready · v1.0.0')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restart & Update' })).toBeTruthy();
  });

  it('offers Later, which keeps the update for the next quit', () => {
    const onDismiss = vi.fn();
    render(<UpdateCard status="downloaded" version="1.0.0" releaseNotes={null} onInstall={noop} onDismiss={onDismiss} />);

    const later = screen.getByRole('button', { name: 'Later' });
    expect(later.getAttribute('title')).toBe('Later · installs when you quit');
    fireEvent.click(later);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
