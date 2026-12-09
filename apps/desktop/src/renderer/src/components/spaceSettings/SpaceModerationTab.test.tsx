// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpaceInfo } from '@chickadee/shared';
import { moveSpace } from '../../lib/spaceMove';
import { setSpaceSwitch } from '../../lib/spaces';
import { SpaceModerationTab } from './SpaceModerationTab';

vi.mock('../../lib/spaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/spaces')>()),
  setSpaceSwitch: vi.fn(),
  transferOwnership: vi.fn(),
  unbanUser: vi.fn(),
}));
vi.mock('../../lib/spaceMove', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/spaceMove')>()),
  moveSpace: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const SPACE: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], spaceKey: 'K'.repeat(43), locked: false, sharedFoldersOff: true, spaceChatOff: false };

function renderTab({ isLive = true, canMove = true, space = SPACE } = {}) {
  render(
    <SpaceModerationTab
      space={space}
      isLive={isLive}
      onlineMembers={[]}
      canMove={canMove}
    />,
  );
  const toggle = (name: string): HTMLElement => screen.getByRole('switch', { name });
  return { toggle };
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
    const { toggle } = renderTab();
    fireEvent.click(toggle('Lock Space'));
    fireEvent.click(toggle('Allow shared folders'));
    fireEvent.click(toggle('Space chat'));
    expect(vi.mocked(setSpaceSwitch).mock.calls).toEqual([
      ['locked', true],
      ['sharedFoldersOff', false],
      ['spaceChatOff', true],
    ]);
  });

  it('says why each switch is out of reach while the Space is not connected', () => {
    renderTab({ isLive: false });
    expect(screen.getByText('Connect to this Space to lock or unlock it.')).toBeTruthy();
    expect(screen.getAllByText('Connect to this Space to change this.')).toHaveLength(2);
  });
});

describe('Move to a new Space', () => {
  const MOVE_ROW = 'Move to a new Space';

  it('is offered only with the Space key, and not on a live server that cannot relay it', () => {
    renderTab({ canMove: false });
    expect(screen.queryByText(MOVE_ROW)).toBeNull();
    cleanup();
    renderTab({ space: { ...SPACE, spaceKey: undefined } });
    expect(screen.queryByText(MOVE_ROW)).toBeNull();
    cleanup();
    renderTab({ isLive: false, canMove: false });
    expect(screen.getByText('Connect to this Space to move it.')).toBeTruthy();
  });

  it('moves under the name the dialog holds, which starts as the current one', () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    const name = screen.getByRole('textbox');
    expect((name as HTMLInputElement).value).toBe('Lounge');
    const confirm = (): HTMLButtonElement => screen.getAllByRole('button', { name: 'Move' }).at(-1) as HTMLButtonElement;
    fireEvent.change(name, { target: { value: '  ' } });
    expect(confirm().disabled).toBe(true);
    fireEvent.change(name, { target: { value: 'Fresh Start' } });
    fireEvent.click(confirm());
    expect(moveSpace).toHaveBeenCalledWith('Fresh Start');
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
