// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { AboutModal } from './AboutModal';

describe('AboutModal', () => {
  afterEach(() => {
    cleanup();
  });

  const baseProps = {
    onClose: vi.fn(),
    updateStatus: 'not-available' as const,
    updateVersion: null,
    updateError: null,
    onCheckForUpdates: vi.fn(),
    onOpenSettings: vi.fn(),
  };

  it('renders About tab by default with app information', () => {
    render(<AboutModal {...baseProps} />);

    expect(screen.getByText('CHICKADEE CHAT')).toBeDefined();
    expect(screen.getByText('Chickadee Chat')).toBeDefined();
    expect(screen.getByText('Check for Updates')).toBeDefined();
    expect(screen.getByText('A lightweight peer-to-peer chat app for friends.')).toBeDefined();
    expect(screen.getByText("You're up to date.")).toBeDefined();
    expect(screen.getByRole('button', { name: 'Close settings' })).toBeDefined();
  });

  it('switches to Help tab on click', () => {
    render(<AboutModal {...baseProps} />);

    const helpTab = screen.getByRole('button', { name: 'Help' });
    fireEvent.click(helpTab);

    expect(screen.getByRole('heading', { level: 2, name: 'Help' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 3, name: 'Getting started' })).toBeDefined();
    expect(screen.getByText('Ctrl+F')).toBeDefined();
  });

  it('switches to Legal Information tab on click', () => {
    render(<AboutModal {...baseProps} />);

    const legalTab = screen.getByRole('button', { name: 'Legal Information' });
    fireEvent.click(legalTab);

    expect(screen.getByRole('heading', { level: 2, name: 'Legal Information' })).toBeDefined();
    expect(screen.getByText(/Chickadee Chat is built with the following open-source software/)).toBeDefined();
  });

  it('calls onOpenSettings and onClose when Settings button is clicked', () => {
    const onOpenSettings = vi.fn();
    const onClose = vi.fn();
    render(<AboutModal {...baseProps} onOpenSettings={onOpenSettings} onClose={onClose} />);

    const settingsBtn = screen.getByRole('button', { name: 'Settings' });
    fireEvent.click(settingsBtn);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('triggers onCheckForUpdates on clicking the update button', () => {
    const onCheckForUpdates = vi.fn();
    render(<AboutModal {...baseProps} onCheckForUpdates={onCheckForUpdates} />);

    const updateBtn = screen.getByRole('button', { name: 'Check for Updates' });
    fireEvent.click(updateBtn);

    expect(onCheckForUpdates).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when Escape key is pressed', () => {
    const onClose = vi.fn();
    render(<AboutModal {...baseProps} onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
