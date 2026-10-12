// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';
import { SpaceSettingsModal } from './SpaceSettingsModal';

afterEach(cleanup);

const space: SpaceInfo = {
  id: 'space-1',
  name: 'Test Space',
  ownerId: 'user-1',
  rooms: [],
};

const baseProps = {
  space,
  myUserId: 'user-1',
  onEdit: vi.fn(),
  onClaimOwnership: vi.fn(),
  onClose: vi.fn(),
  isLive: false,
  onSetSwitch: vi.fn(),
  onlineMembers: [],
  onTransferOwnership: vi.fn(),
  onUnban: vi.fn(),
  onSaveFallbacks: vi.fn(),
  onDeleteSpace: vi.fn(),
};

describe('SpaceSettingsModal — Sidebar Delete/Leave action', () => {
  it('renders Delete Space in sidebar for owner and arms before deleting', () => {
    const onDeleteSpace = vi.fn();
    const onClose = vi.fn();

    render(
      <SpaceSettingsModal
        {...baseProps}
        myUserId="user-1"
        onDeleteSpace={onDeleteSpace}
        onClose={onClose}
      />,
    );

    const deleteBtn = screen.getByRole('button', { name: 'Delete Space' });
    expect(deleteBtn).toBeDefined();

    // First click arms the button
    fireEvent.click(deleteBtn);
    expect(onDeleteSpace).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole('button', { name: 'Confirm delete?' });
    expect(confirmBtn).toBeDefined();

    // Second click confirms delete and closes modal
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(confirmBtn);
    later.mockRestore();
    expect(onDeleteSpace).toHaveBeenCalledWith('space-1');
    expect(onClose).toHaveBeenCalled();
  });

  it('renders Leave Space in sidebar for non-owner and arms before leaving', () => {
    const onDeleteSpace = vi.fn();
    const onClose = vi.fn();

    render(
      <SpaceSettingsModal
        {...baseProps}
        myUserId="other-user"
        onDeleteSpace={onDeleteSpace}
        onClose={onClose}
      />,
    );

    const leaveBtn = screen.getByRole('button', { name: 'Leave Space' });
    expect(leaveBtn).toBeDefined();

    // First click arms the button
    fireEvent.click(leaveBtn);
    expect(onDeleteSpace).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole('button', { name: 'Confirm leave?' });
    expect(confirmBtn).toBeDefined();

    // Second click confirms leave and closes modal
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(confirmBtn);
    later.mockRestore();
    expect(onDeleteSpace).toHaveBeenCalledWith('space-1');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('SpaceSettingsModal — text fields', () => {
  it('shows a rename that lands while open, and saves a join secret alone', () => {
    const onEdit = vi.fn();
    const { rerender } = render(<SpaceSettingsModal {...baseProps} onEdit={onEdit} />);
    rerender(<SpaceSettingsModal {...baseProps} onEdit={onEdit} space={{ ...space, name: 'Renamed' }} />);
    expect((screen.getByLabelText('Space name') as HTMLInputElement).value).toBe('Renamed');

    fireEvent.click(screen.getByRole('button', { name: 'Connection' }));
    const secret = screen.getByLabelText('Join secret');
    fireEvent.change(secret, { target: { value: 'hunter2' } });
    fireEvent.blur(secret);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith({ joinSecret: 'hunter2' });
  });

  it('refuses a signaling URL under its message without editing', () => {
    const onEdit = vi.fn();
    render(<SpaceSettingsModal {...baseProps} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Connection' }));
    const url = screen.getByLabelText('Signaling server URL');
    fireEvent.change(url, { target: { value: 'http://nope' } });
    fireEvent.blur(url);
    expect(screen.getByText(/wss:\/\/example\.com/)).toBeTruthy();
    expect(onEdit).not.toHaveBeenCalled();
  });
});

describe('SpaceSettingsModal — Claim ownership', () => {
  const unowned = { ...space, ownerId: null };

  it('claims an unowned Space while connected to it', () => {
    const onClaimOwnership = vi.fn();
    render(<SpaceSettingsModal {...baseProps} space={unowned} myUserId="user-2" isLive onClaimOwnership={onClaimOwnership} />);

    fireEvent.click(screen.getByRole('button', { name: 'Claim ownership' }));
    expect(onClaimOwnership).toHaveBeenCalledWith('space-1');
  });

  it('asks to connect first rather than offering a claim that cannot be sent', () => {
    render(<SpaceSettingsModal {...baseProps} space={unowned} myUserId="user-2" />);

    expect(screen.queryByRole('button', { name: 'Claim ownership' })).toBeNull();
    expect(screen.getByText('This Space has no owner yet. Connect to it to claim ownership.')).toBeDefined();
  });
});
