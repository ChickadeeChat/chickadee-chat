// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceRoom } from '@chickadee/shared';
import type { SeenPeer } from '../../lib/peerBoxes';
import { joinRoom, resetCurrentRoom } from '../../lib/currentRoom';
import { resetPresence, writePresence } from '../../lib/presence';
import { subscribeOutbox, type OutboxMessage } from '../../lib/outbox';
import { readSetting, store, writeSettings } from '../../lib/settings';
import { readOpenModal, resetModals } from '../../lib/modals';
import { RoomContextMenu } from './RoomContextMenu';

afterEach(cleanup);

const room: SpaceRoom = { id: 'gaming', label: 'Gaming', icon: 'sofa' };
const sends: OutboxMessage[] = [];
let stop: () => void;

const asOwner = (rooms: SpaceRoom[] = [room]): void =>
  writeSettings({ spaces: [{ id: 's', name: 'S', ownerId: store.getUserId(), rooms }], activeSpaceId: 's' });
const connect = (): void => act(() => writePresence((s) => ({ ...s, status: 'connected' })));
const someoneIn = (): void =>
  act(() =>
    writePresence((s) => ({ ...s, spacePresence: [{ peer: { id: 'sess-a', userId: 'a' } as SeenPeer, roomId: 'gaming' }] })),
  );

beforeEach(() => {
  resetPresence();
  resetCurrentRoom();
  sends.length = 0;
  stop = subscribeOutbox((m) => sends.push(m));
  writeSettings({ spaces: [{ id: 's', name: 'S', rooms: [room] }], activeSpaceId: 's' });
});
afterEach(() => {
  stop();
  resetModals();
});

const props = (r: SpaceRoom = room) => ({ menu: { room: r, x: 10, y: 20 }, onClose: vi.fn() });

const labels = (c: HTMLElement): string[] =>
  Array.from(c.querySelectorAll('.menu-item')).map((b) => b.textContent?.trim() ?? '');

const itemNamed = (c: HTMLElement, text: string): HTMLButtonElement =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
    b.textContent?.includes(text),
  )!;

describe('RoomContextMenu', () => {
  it('offers everyone Room Settings, and nothing they have no authority for', () => {
    const { container } = render(<RoomContextMenu {...props()} />);
    expect(labels(container)).toEqual(['Room Settings']);
  });

  it('adds the lock for moderation authority and Delete room for management', () => {
    asOwner();
    connect();
    someoneIn();
    const { container } = render(<RoomContextMenu {...props()} />);
    const shown = labels(container);
    expect([shown[0], shown[1], shown.at(-1)]).toEqual(['Room Settings', 'Lock room', 'Delete room']);
  });

  it('sends the lock from the menu and closes', () => {
    asOwner();
    connect();
    someoneIn();
    const p = props();
    const { container } = render(<RoomContextMenu {...p} />);

    fireEvent.click(itemNamed(container, 'Lock room'));

    expect(sends).toEqual([{ type: 'set-room-lock', room: 'gaming', locked: true }]);
    expect(p.onClose).toHaveBeenCalled();
  });

  it('gives managers, not moderators, a switch per saved feature that flips it and leaves the menu open', () => {
    const quiet: SpaceRoom = { ...room, featuresOff: ['reactions'] };
    const p = props(quiet);

    // A moderator: silver in the room they are in, but not the owner or the room's creator.
    writePresence((s) => ({ ...s, selfId: 'me-sess', moderatorId: 'me-sess' }));
    connect();
    act(() => void joinRoom('gaming'));
    const moderator = render(<RoomContextMenu {...p} />);
    expect(labels(moderator.container)).toEqual(['Room Settings', 'Lock room']);
    moderator.unmount();

    asOwner([quiet]);
    const { container } = render(<RoomContextMenu {...p} />);
    const switches = Array.from(container.querySelectorAll('[role="menuitemcheckbox"]'));
    expect(switches.map((s) => [s.textContent, s.getAttribute('aria-checked')])).toEqual([
      ['Soundboard', 'true'],
      ['Chat', 'true'],
      ['Reactions', 'false'],
    ]);

    fireEvent.click(itemNamed(container, 'Chat'));
    expect(readSetting('spaces')[0]!.rooms[0]!.featuresOff).toEqual(['chat', 'reactions']);
    fireEvent.click(itemNamed(container, 'Reactions'));
    expect(readSetting('spaces')[0]!.rooms[0]!.featuresOff).toEqual(['chat']);
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it('opens Room Settings for the room it was opened on', () => {
    const p = props();
    const { container } = render(<RoomContextMenu {...p} />);
    fireEvent.click(itemNamed(container, 'Room Settings'));
    expect(readOpenModal()).toEqual({ kind: 'roomSettings', roomId: 'gaming' });
  });

  it('arms before deleting, so one stray click cannot delete a room', () => {
    asOwner();
    const { container } = render(<RoomContextMenu {...props()} />);

    const del = itemNamed(container, 'Delete room');
    fireEvent.click(del);
    expect(readSetting('spaces')[0]!.rooms).toHaveLength(1);

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(del);
    later.mockRestore();
    expect(readSetting('spaces')[0]!.rooms).toEqual([]);
  });

  it('renders dividers separating sections when features and delete are present', () => {
    const { container: plain } = render(<RoomContextMenu {...props()} />);
    expect(plain.querySelectorAll('.menu-divider').length).toBe(0);

    asOwner();
    const { container: full } = render(<RoomContextMenu {...props()} />);
    expect(full.querySelectorAll('.menu-divider').length).toBe(2);
  });
});
