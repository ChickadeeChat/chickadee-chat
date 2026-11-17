// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

vi.hoisted(() => {
  (window as unknown as { chickadee: unknown }).chickadee = { signalingUrl: 'wss://default.example' };
});

import { SpaceConnectionTab } from './SpaceConnectionTab';
import { readOpenModal, resetModals } from '../../lib/modals';

afterEach(() => {
  cleanup();
  resetModals();
});

const FRESH = 'Members follow once they paste a fresh code.';
const COMMUNITY = 'Members follow once they pick Public community server too.';

function setup(extra: Partial<SpaceInfo> = {}, isActive = false) {
  const onEdit = vi.fn();
  const onSetServer = vi.fn();
  render(
    <SpaceConnectionTab
      space={{ id: 's', name: 'Den', rooms: [], ...extra }}
      isOwner
      isLive
      isActive={isActive}
      onEdit={onEdit}
      onSetServer={onSetServer}
      onSaveFallbacks={vi.fn()}
    />,
  );
  return { onEdit, onSetServer };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('SpaceConnectionTab: status', () => {
  it('has no Status card for a Space that is neither active nor hosted', () => {
    setup();
    expect(screen.queryByText('Status')).toBeNull();
  });

  it('shows the signaling server row for the active Space', () => {
    setup({}, true);
    expect(screen.getByText('Status')).toBeTruthy();
    expect(screen.getByText('Signaling server')).toBeTruthy();
    expect(screen.queryByText('Hosting settings')).toBeNull();
  });

  it('opens Settings on the Hosting tab from a hosted Space', () => {
    setup({ hosted: true });
    expect(screen.queryByText('Signaling server')).toBeNull();
    click('Open');
    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'connection', section: 'section-connection-host' });
  });
});

describe('SpaceConnectionTab: where it lives', () => {
  it('shows community active for an unpinned Space, and hosting here says to paste a fresh code', () => {
    const { onSetServer } = setup();
    expect(screen.getByRole('button', { name: 'Public community server' }).className).toContain('seg-btn--active');
    expect(screen.queryByLabelText('Signaling server URL')).toBeNull();
    click('Host on this PC');
    expect(onSetServer).toHaveBeenCalledWith('here');
    expect(screen.getByText(FRESH)).toBeTruthy();
  });

  it('moves a hosted Space to the community server and says members pick it too', () => {
    const { onSetServer } = setup({ hosted: true });
    click('Public community server');
    expect(onSetServer).toHaveBeenCalledWith('');
    expect(screen.getByText(COMMUNITY)).toBeTruthy();
  });

  it('opens the address field for Custom server and moves the Space when one is committed', () => {
    const { onEdit, onSetServer } = setup({ hosted: true });
    click('Custom server');
    expect(onSetServer).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
    const input = screen.getByLabelText('Signaling server URL');
    fireEvent.change(input, { target: { value: 'wss://own.example' } });
    fireEvent.blur(input);
    expect(onEdit).toHaveBeenCalledWith({ customSignalingUrl: 'wss://own.example' });
    expect(screen.getByText(FRESH)).toBeTruthy();
  });

  it('does nothing when the active option is clicked, or when Custom is closed back to where the Space is', () => {
    const { onSetServer, onEdit } = setup();
    click('Public community server');
    click('Custom server');
    click('Public community server');
    expect(screen.queryByLabelText('Signaling server URL')).toBeNull();
    expect(onSetServer).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.queryByText(FRESH)).toBeNull();
    expect(screen.queryByText(COMMUNITY)).toBeNull();
  });

  it('shows the join secret on a community Space only when one is saved', () => {
    setup({ joinSecret: 'hunter2' });
    expect(screen.getByLabelText('Join secret')).toBeTruthy();
    cleanup();
    setup();
    expect(screen.queryByLabelText('Join secret')).toBeNull();
  });
});
