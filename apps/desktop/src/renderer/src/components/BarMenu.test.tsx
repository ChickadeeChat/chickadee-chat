// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import { closeModal, readOpenModal } from '../lib/modals';
import { TAB_LABELS } from './settings/settingsRows';
import { BarMenu } from './BarMenu';

const fakeRect = { top: 100, bottom: 140, left: 200, right: 250, width: 50, height: 40, x: 200, y: 100, toJSON: () => {} } as DOMRect;

afterEach(() => {
  cleanup();
  closeModal();
});

describe('BarMenu', () => {
  it.each(['audio', 'video'] as const)('its cog closes the menu and opens Settings at the %s tab', (tab) => {
    const onClose = vi.fn();
    render(
      <BarMenu anchorRect={fakeRect} onClose={onClose} settingsTab={tab} head={<span>Head</span>}>
        <span>Body</span>
      </BarMenu>,
    );
    expect(screen.getByText('Head')).not.toBeNull();
    expect(screen.getByText('Body')).not.toBeNull();

    fireEvent.click(screen.getByLabelText(`${TAB_LABELS[tab]} settings`));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(readOpenModal()).toEqual({ kind: 'settings', tab });
  });
});
