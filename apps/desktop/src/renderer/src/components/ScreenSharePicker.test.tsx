// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import.
let ScreenSharePicker: typeof import('./ScreenSharePicker').ScreenSharePicker;

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'me' },
    saveSettings: vi.fn(),
    getScreenSources: vi.fn(() => Promise.resolve([])),
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ ScreenSharePicker } = await import('./ScreenSharePicker'));
});

afterEach(cleanup);

async function renderPicker(onClose = vi.fn()): Promise<void> {
  render(<ScreenSharePicker onPick={vi.fn()} onClose={onClose} />);
  await screen.findByText('No shareable sources found.');
}

describe('ScreenSharePicker', () => {
  it('is a modal dialog', async () => {
    await renderPicker();
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true');
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    await renderPicker(onClose);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
