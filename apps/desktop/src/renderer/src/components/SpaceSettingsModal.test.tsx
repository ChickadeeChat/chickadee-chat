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
  onSave: vi.fn(),
  onSaveBanner: vi.fn(),
  onSaveUiAccent: vi.fn(),
  onClaimOwnership: vi.fn(),
  onClose: vi.fn(),
  isLive: false,
  spaceLocked: false,
  onToggleSpaceLock: vi.fn(),
  onlineMembers: [],
  onTransferOwnership: vi.fn(),
  onUnban: vi.fn(),
  fallbackSignalingUrls: [],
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
    fireEvent.click(confirmBtn);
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
    fireEvent.click(confirmBtn);
    expect(onDeleteSpace).toHaveBeenCalledWith('space-1');
    expect(onClose).toHaveBeenCalled();
  });
});
