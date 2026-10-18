// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpaceInfo } from '@chickadee/shared';
import { SpaceModerationTab } from './SpaceModerationTab';

afterEach(cleanup);

const SPACE: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], locked: false, sharedFoldersOff: true, spaceChatOff: false };

function renderTab(isLive = true) {
  const onSetSwitch = vi.fn();
  render(
    <SpaceModerationTab
      space={SPACE}
      isLive={isLive}
      onSetSwitch={onSetSwitch}
      onlineMembers={[]}
      onTransferOwnership={vi.fn()}
      onUnban={vi.fn()}
    />,
  );
  const toggle = (name: string): HTMLElement => screen.getByRole('switch', { name });
  return { onSetSwitch, toggle };
}

describe('the Space switches', () => {
  // Shared folders and Space chat read as "allowed" while their switch, which turns them off, is off.
  it('shows each switch, inverted for the ones that turn a feature off', () => {
    const { toggle } = renderTab();
    expect(toggle('Lock Space').getAttribute('aria-checked')).toBe('false');
    expect(toggle('Allow shared folders').getAttribute('aria-checked')).toBe('false');
    expect(toggle('Space chat').getAttribute('aria-checked')).toBe('true');
  });

  it('flips the switch a toggle stands for', () => {
    const { onSetSwitch, toggle } = renderTab();
    fireEvent.click(toggle('Lock Space'));
    fireEvent.click(toggle('Allow shared folders'));
    fireEvent.click(toggle('Space chat'));
    expect(onSetSwitch.mock.calls).toEqual([
      ['locked', true],
      ['sharedFoldersOff', false],
      ['spaceChatOff', true],
    ]);
  });

  it('says why each switch is out of reach while the Space is not connected', () => {
    renderTab(false);
    expect(screen.getByText('Connect to this Space to lock or unlock it.')).toBeTruthy();
    expect(screen.getAllByText('Connect to this Space to change this.')).toHaveLength(2);
  });
});
