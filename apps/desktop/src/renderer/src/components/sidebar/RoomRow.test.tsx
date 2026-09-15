// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Room } from '@chickadee/shared';
import type { SpaceUser } from '../../hooks/useSpacePresence';
import { RoomRow } from './RoomRow';

// jsdom has no AnimationEvent, so React DOM would listen for the prefixed
// webkitAnimationEnd, which Chromium never fires. It has to exist before react-dom loads.
vi.hoisted(() => {
  if (!('AnimationEvent' in globalThis)) Object.assign(globalThis, { AnimationEvent: class extends Event {} });
});

afterEach(cleanup);

const room: Room = { id: 'duo', label: 'Duo', icon: 'sofa', userLimit: 2 };

const inside = (id: string): SpaceUser => ({
  id,
  name: id,
  initial: id.charAt(0).toUpperCase(),
  color: '#ff6700',
  status: 'online',
  where: '',
  roomId: 'duo',
  statusEmoji: '',
  statusText: '',
});

const baseProps = {
  room,
  currentRoomId: null,
  users: [] as SpaceUser[],
  selfName: 'Me',
  selfInitial: 'M',
  selfColor: '#ff6700',
  selfStatus: 'online' as const,
  selfSpeaking: false,
  speakingUserIds: new Set<string>(),
  mutedUserIds: new Set<string>(),
  onTogglePeerMute: vi.fn(),
  onSelectRoom: vi.fn(),
  onContextMenu: vi.fn(),
  onRoomSettings: vi.fn(),
};

const refused = (c: HTMLElement, selector: string): boolean =>
  c.querySelector(selector)!.classList.contains('room-row__refused');

describe('RoomRow refusal flash', () => {
  it('flashes the lock when the click is refused for it, until the flash ends', () => {
    const { container } = render(<RoomRow {...baseProps} locked onSelectRoom={() => 'room-locked'} />);

    fireEvent.click(container.querySelector('.room-row__main')!);
    expect(refused(container, '.room-row__lock')).toBe(true);

    fireEvent.animationEnd(container.querySelector('.room-row__lock')!);
    expect(refused(container, '.room-row__lock')).toBe(false);
  });

  it('flashes the count, not the lock, when the room is full', () => {
    const { container } = render(
      <RoomRow {...baseProps} locked users={[inside('a'), inside('b')]} onSelectRoom={() => 'room-full'} />,
    );

    fireEvent.click(container.querySelector('.room-row__main')!);
    expect(refused(container, '.room-row__count')).toBe(true);
    expect(refused(container, '.room-row__lock')).toBe(false);
  });

  it('flashes nothing for a click it accepted', () => {
    const { container } = render(<RoomRow {...baseProps} locked onSelectRoom={() => undefined} />);

    fireEvent.click(container.querySelector('.room-row__main')!);
    expect(container.querySelector('.room-row__refused')).toBeNull();
  });
});

describe('RoomRow capacity count', () => {
  it('renders count with empty class for room with no users', () => {
    const { container } = render(<RoomRow {...baseProps} users={[]} />);
    const count = container.querySelector('.room-row__count');
    expect(count).not.toBeNull();
    expect(count?.classList.contains('room-row__count--empty')).toBe(true);
    expect(count?.textContent).toBe('0/2');
    expect(count?.getAttribute('title')).toBe('0/2');
  });

  it('renders count without empty class for room with users', () => {
    const { container } = render(<RoomRow {...baseProps} users={[inside('a')]} />);
    const count = container.querySelector('.room-row__count');
    expect(count).not.toBeNull();
    expect(count?.classList.contains('room-row__count--empty')).toBe(false);
    expect(count?.textContent).toBe('1/2');
    expect(count?.getAttribute('title')).toBe('1/2');
  });

  it('renders default capacity of 8 when room has no userLimit', () => {
    const defaultRoom: Room = { id: 'lounge', label: 'Lounge', icon: 'sofa' };
    const { container } = render(<RoomRow {...baseProps} room={defaultRoom} users={[]} />);
    const count = container.querySelector('.room-row__count');
    expect(count?.textContent).toBe('0/8');
    expect(count?.getAttribute('title')).toBe('0/8');
  });
});

