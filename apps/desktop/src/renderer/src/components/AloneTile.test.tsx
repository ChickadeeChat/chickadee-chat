// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpaceInfo, SpaceRoom } from '@chickadee/shared';
import type { SpaceUser } from '../hooks/useSpacePresence';
import { AloneTile } from './AloneTile';

const mocks = vi.hoisted(() => ({
  clickRoom: vi.fn<(id: string) => string | undefined>(),
  copyInviteCode: vi.fn<(...a: unknown[]) => Promise<boolean>>(),
  showToast: vi.fn(),
}));
vi.mock('../lib/currentRoom', () => ({ clickRoom: mocks.clickRoom }));
vi.mock('../lib/spaceKey', () => ({ copyInviteCode: mocks.copyInviteCode }));
vi.mock('../lib/toasts', () => ({ showToast: mocks.showToast }));
vi.mock('../hooks/useCurrentRoom', () => ({ useCurrentRoom: () => 'mine' }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const room = (id: string): SpaceRoom => ({ id, label: id.toUpperCase(), icon: 'hash' }) as SpaceRoom;
const ROOMS = ['mine', 'a', 'b', 'c', 'd', 'e'].map(room);
const SPACE = { id: 'space-1', name: 'Lounge', rooms: ROOMS } as SpaceInfo;
const user = (id: string, roomId: string | undefined, status: SpaceUser['status'] = 'online'): SpaceUser =>
  ({ id, name: id, initial: id[0], color: '#33ccff', status, where: '', roomId, statusEmoji: '', statusText: '' }) as SpaceUser;

const tile = (space = SPACE, users: SpaceUser[] = []) =>
  render(<AloneTile space={space} userId="me" rooms={ROOMS} users={users} />);
const roomButtons = (container: HTMLElement): string[] =>
  [...container.querySelectorAll('.alone-tile__room-name')].map((n) => n.textContent ?? '');

describe('AloneTile', () => {
  it('offers the first three other rooms someone online is in, and moves us to one on a click', () => {
    const { container, getByTitle } = tile(SPACE, [
      user('in-mine', 'mine'),
      user('gone', 'a', 'offline'),
      user('ada', 'b'),
      user('bo', 'c'),
      user('cy', 'd'),
      user('dee', 'e'),
      user('lounge', undefined),
    ]);
    expect(roomButtons(container)).toEqual(['B', 'C', 'D']);
    fireEvent.click(getByTitle('Join C'));
    expect(mocks.clickRoom).toHaveBeenCalledWith('c');
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('shows three faces of a room and counts the rest', () => {
    const { container } = tile(SPACE, ['p', 'q', 'r', 's', 't'].map((id) => user(id, 'a')));
    expect(container.querySelectorAll('.alone-tile__avatars .avatar')).toHaveLength(3);
    expect(container.querySelector('.alone-tile__more')?.textContent).toBe('+2');
  });

  it('says why a room turned us away', () => {
    mocks.clickRoom.mockReturnValue('room-full');
    const { getByTitle } = tile(SPACE, [user('ada', 'a')]);
    fireEvent.click(getByTitle('Join A'));
    expect(mocks.showToast).toHaveBeenCalledWith('That room is full.');
  });

  it('lists no rooms with nobody elsewhere, and copies the invite code', async () => {
    mocks.copyInviteCode.mockResolvedValue(true);
    const { container, getByRole } = tile();
    expect(container.querySelector('.alone-tile__rooms')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Copy invite code' }));
    expect(mocks.copyInviteCode).toHaveBeenCalledWith(SPACE, 'me');
    await waitFor(() => getByRole('button', { name: 'Copied' }));
  });

  it('offers no invite while the Space is locked', () => {
    const { queryByRole } = tile({ ...SPACE, locked: true });
    expect(queryByRole('button', { name: 'Copy invite code' })).toBeNull();
  });
});
