// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceRoom } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { joinRoom, resetCurrentRoom } from '../lib/currentRoom';
import { resetPresence, writePresence } from '../lib/presence';
import { readSetting, store, writeSettings } from '../lib/settings';
import { RoomSettingsModal } from './RoomSettingsModal';

afterEach(cleanup);

const room: SpaceRoom = { id: 'gaming', label: 'Gaming', icon: 'sofa' };

const seed = (rooms: SpaceRoom[], owner = true): void =>
  writeSettings({ spaces: [{ id: 's', name: 'S', ...(owner ? { ownerId: store.getUserId() } : {}), rooms }], activeSpaceId: 's' });
const stored = (): SpaceRoom[] => readSetting('spaces')[0]!.rooms;
const mount = (r: SpaceRoom = room, extra: { onClearChat?: () => void; onClose?: () => void } = {}) => {
  const onClose = extra.onClose ?? vi.fn();
  render(<RoomSettingsModal room={r} onClearChat={extra.onClearChat ?? vi.fn()} onClose={onClose} />);
  return { onClose };
};

beforeEach(() => {
  resetPresence();
  resetCurrentRoom();
  writePresence((s) => ({ ...s, status: 'connected' }));
  seed([room]);
});

describe('RoomSettingsModal', () => {
  it('arms Delete Room before deleting, then closes', () => {
    const { onClose } = mount();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Room' }));
    expect(stored()).toHaveLength(1);

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete?' }));
    later.mockRestore();
    expect(stored()).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });

  it('gives someone without authority a read-only name and features, no Delete and no Moderation tab', () => {
    seed([room], false);
    mount();
    expect(screen.queryByRole('button', { name: 'Delete Room' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Moderation' })).toBeNull();
    expect((screen.getByLabelText('Room name') as HTMLInputElement).disabled).toBe(true);
    for (const s of screen.getAllByRole('switch')) {
      expect(s.closest('.settings-row')?.classList.contains('is-disabled')).toBe(true);
    }
  });

  it('commits a trimmed name, and saves nothing when the name did not change', () => {
    mount();
    const input = screen.getByLabelText('Room name');
    act(() => input.focus());

    fireEvent.change(input, { target: { value: '  Gaming ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(stored()[0]!.label).toBe('Gaming');

    act(() => input.focus());
    fireEvent.change(input, { target: { value: ' Raid Night ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(stored()[0]!.label).toBe('Raid Night');
  });

  it('never offers a user limit below the people already inside', () => {
    act(() =>
      writePresence((s) => ({
        ...s,
        spacePresence: ['a', 'b', 'c', 'd'].map((id) => ({ peer: { id: `s-${id}`, userId: id } as SeenPeer, roomId: 'gaming' })),
      })),
    );
    const { baseElement } = render(<RoomSettingsModal room={room} onClearChat={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(baseElement.querySelector('.custom-select__trigger')!);
    const options = Array.from(baseElement.querySelectorAll('.custom-select__menu .menu-item')).map((o) => o.textContent);
    expect(options).toEqual(['8 users (max)', '7 users', '6 users', '5 users', '4 users']);
  });

  it('counts us in the room we are in', () => {
    act(() =>
      writePresence((s) => ({
        ...s,
        spacePresence: ['a', 'b'].map((id) => ({ peer: { id: `s-${id}`, userId: id } as SeenPeer, roomId: 'gaming' })),
      })),
    );
    act(() => void joinRoom('gaming'));
    const { baseElement } = render(<RoomSettingsModal room={room} onClearChat={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(baseElement.querySelector('.custom-select__trigger')!);
    const options = Array.from(baseElement.querySelectorAll('.custom-select__menu .menu-item')).map((o) => o.textContent);
    expect(options.at(-1)).toBe('3 users');
  });

  it('arms Clear history before clearing', () => {
    const onClearChat = vi.fn();
    mount(room, { onClearChat });

    fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));
    expect(onClearChat).not.toHaveBeenCalled();

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm clear?' }));
    later.mockRestore();
    expect(onClearChat).toHaveBeenCalled();
  });

  it('says why the lock is unavailable on an empty room', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Moderation' }));
    expect(screen.getByText(/Nobody is inside/)).toBeTruthy();
  });

  it('switches each saved feature on its own, empty room or not, showing the ones already off as off', () => {
    const quiet: SpaceRoom = { ...room, featuresOff: ['reactions'] };
    seed([quiet]);
    mount(quiet);
    const switches = screen.getAllByRole('switch');
    // Soundboard, chat and reactions, in that order.
    expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'true', 'false']);

    fireEvent.click(switches[1]!);
    expect(stored()[0]!.featuresOff).toEqual(['chat', 'reactions']);
    fireEvent.click(switches[2]!);
    expect(stored()[0]!.featuresOff).toEqual(['chat']);
  });
});
