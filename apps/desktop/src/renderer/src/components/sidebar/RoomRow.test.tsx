// @vitest-environment jsdom
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { SpaceRoom, ServerMessage } from '@chickadee/shared';
import type { SeenPeer } from '../../lib/peerBoxes';
import type { SpaceUser } from '../../hooks/useSpacePresence';
import { applyPresenceUpdate } from '../../hooks/presenceReducer';
import { resetPresence, writePresence } from '../../lib/presence';
import { joinRoom, resetCurrentRoom } from '../../lib/currentRoom';
import { contrastInk } from '../../lib/userColors';
import { readSetting, writeSettings } from '../../lib/settings';
import { resetTransmitting, writeTransmitting } from '../../lib/transmit';
import { resetMuted, writeMuted } from '../../lib/mute';
import { localCaptureFake as capture } from '../../lib/localCaptureFake';
import { RoomAvatar, RoomRow } from './RoomRow';

vi.mock('../../lib/localCapture', async () => (await import('../../lib/localCaptureFake')).localCaptureFake);

// jsdom has no AnimationEvent, so React DOM would listen for the prefixed
// webkitAnimationEnd, which Chromium never fires. It has to exist before react-dom loads.
vi.hoisted(() => {
  if (!('AnimationEvent' in globalThis)) Object.assign(globalThis, { AnimationEvent: class extends Event {} });
});

afterEach(cleanup);

const member = (userId: string): SeenPeer => ({ id: `sess-${userId}`, userId, speaking: false }) as SeenPeer;
const speak = (userId: string): void =>
  act(() =>
    writePresence((s) =>
      applyPresenceUpdate(s, { type: 'speaking-state', from: `sess-${userId}`, speaking: true } as ServerMessage),
    ),
  );

const room: SpaceRoom = { id: 'duo', label: 'Duo', icon: 'sofa', userLimit: 2 };

beforeEach(() => {
  resetPresence();
  resetTransmitting();
  resetMuted();
  capture.reset();
  resetCurrentRoom();
  writePresence((s) => ({ ...s, peers: [member('a'), member('b')] }));
  writeSettings({ spaces: [{ id: 's', name: 'S', rooms: [room] }], activeSpaceId: 's', compactMode: false, peerVolumes: {} });
});

/** Who the server says is in `duo`, which is where the row's count and the join rules read from. */
const present = (...ids: string[]): void =>
  act(() => writePresence((s) => ({ ...s, spacePresence: ids.map((id) => ({ peer: member(id), roomId: 'duo' })) })));
const lockDuo = (): void => act(() => writePresence((s) => ({ ...s, lockedRooms: ['duo'] })));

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
  statusGame: false,
  statusOther: '',
});

const baseProps = {
  room,
  users: [] as SpaceUser[],
  self: { name: 'Me', initial: 'M', color: '#ff6700', status: 'online' as const, avatarUrl: null },
  onContextMenu: vi.fn(),
};

const refused = (c: HTMLElement, selector: string): boolean =>
  c.querySelector(selector)!.classList.contains('room-row__refused');

describe('RoomRow refusal flash', () => {
  it('flashes the lock when the click is refused for it, until the flash ends', () => {
    lockDuo();
    const { container } = render(<RoomRow {...baseProps} />);

    fireEvent.click(container.querySelector('.room-row__main')!);
    expect(refused(container, '.room-row__lock')).toBe(true);

    fireEvent.animationEnd(container.querySelector('.room-row__lock')!);
    expect(refused(container, '.room-row__lock')).toBe(false);
  });

  it('flashes the count, not the lock, when the room is full', () => {
    present('a', 'b');
    const { container } = render(<RoomRow {...baseProps} users={[inside('a'), inside('b')]} />);

    fireEvent.click(container.querySelector('.room-row__main')!);
    expect(refused(container, '.room-row__count')).toBe(true);
    expect(container.querySelector('.room-row__lock')).toBeNull();
  });

  it('flashes nothing for a click it accepted', () => {
    const { container } = render(<RoomRow {...baseProps} />);

    fireEvent.click(container.querySelector('.room-row__main')!);
    expect(container.querySelector('.room-row__refused')).toBeNull();
  });
});

describe('RoomRow speaking outline', () => {
  it('outlines a speaking member, and ourselves while we transmit, in the room we are in', () => {
    speak('a');
    act(() => writeTransmitting(true));
    act(() => void joinRoom('duo'));
    const { container } = render(<RoomRow {...baseProps} users={[inside('a'), inside('b')]} />);
    const speaking = [...container.querySelectorAll('.room-row__avatar--speaking')].map((el) => el.textContent);
    expect(speaking).toEqual(['M', 'A']);
  });

  it('re-renders only our own avatar on our own edge', () => {
    const commits: Record<string, number> = { self: 0, a: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    const props = { active: true };
    render(
      <>
        <Profiler id="self" onRender={onRender}><RoomAvatar {...props} user={inside('self')} /></Profiler>
        <Profiler id="a" onRender={onRender}><RoomAvatar {...props} user={inside('a')} /></Profiler>
      </>,
    );
    commits.self = 0;
    commits.a = 0;

    act(() => writeTransmitting(true));

    expect(commits).toEqual({ self: 1, a: 0 });
  });

  it("re-renders only the avatar of the member whose speaking changed", () => {
    const commits: Record<string, number> = { a: 0, b: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    const props = { active: true };
    render(
      <>
        <Profiler id="a" onRender={onRender}><RoomAvatar {...props} user={inside('a')} /></Profiler>
        <Profiler id="b" onRender={onRender}><RoomAvatar {...props} user={inside('b')} /></Profiler>
      </>,
    );
    commits.a = 0;
    commits.b = 0;

    speak('a');

    expect(commits).toEqual({ a: 1, b: 0 });
  });

  it('shows a silenced member muted, and a click toggles it', () => {
    const { container } = render(<RoomAvatar active user={inside('a')} />);
    const avatar = (): Element => container.querySelector('.room-row__avatar')!;
    expect(container.querySelector('.room-row__avatar-mute')).toBeNull();

    fireEvent.click(avatar());
    expect(readSetting('peerVolumes').a).toBe(0);
    expect(container.querySelector('.room-row__avatar-mute')).not.toBeNull();

    fireEvent.click(avatar());
    expect(readSetting('peerVolumes').a).toBe(1);
    expect(container.querySelector('.room-row__avatar-mute')).toBeNull();
  });

  it('toggles our own mic from our own avatar, and shows the mute', () => {
    const onToggleSelfMute = vi.fn();
    const { container } = render(<RoomAvatar active user={inside('self')} onToggleSelfMute={onToggleSelfMute} />);
    const avatar = container.querySelector('.room-row__avatar')!;
    expect(avatar.getAttribute('title')).toBe('Mute');

    fireEvent.click(avatar);
    expect(onToggleSelfMute).toHaveBeenCalledTimes(1);
    expect(readSetting('peerVolumes').self).toBeUndefined();

    act(() => writeMuted(true));
    expect(avatar.getAttribute('title')).toBe('Unmute');
    expect(container.querySelector('.room-row__avatar-mute')).not.toBeNull();
  });

  it('leaves our avatar unclickable with no mic, still showing the mute', () => {
    act(() => capture.set({ micFailed: true }));
    writeMuted(true);
    const onToggleSelfMute = vi.fn();
    const { container } = render(<RoomAvatar active user={inside('self')} onToggleSelfMute={onToggleSelfMute} />);

    fireEvent.click(container.querySelector('.room-row__avatar')!);
    expect(onToggleSelfMute).not.toHaveBeenCalled();
    expect(container.querySelector('.room-row__avatar-mute')).not.toBeNull();
  });

  it('re-renders only our own avatar on our own mute', () => {
    const commits: Record<string, number> = { self: 0, a: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    render(
      <>
        <Profiler id="self" onRender={onRender}><RoomAvatar active user={inside('self')} /></Profiler>
        <Profiler id="a" onRender={onRender}><RoomAvatar active user={inside('a')} /></Profiler>
      </>,
    );
    commits.self = 0;
    commits.a = 0;

    act(() => writeMuted(true));

    expect(commits).toEqual({ self: 1, a: 0 });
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
    present('a');
    const { container } = render(<RoomRow {...baseProps} users={[inside('a')]} />);
    const count = container.querySelector('.room-row__count');
    expect(count).not.toBeNull();
    expect(count?.classList.contains('room-row__count--empty')).toBe(false);
    expect(count?.textContent).toBe('1/2');
    expect(count?.getAttribute('title')).toBe('1/2');
  });

  it('renders default capacity of 8 when room has no userLimit', () => {
    const defaultRoom: SpaceRoom = { id: 'lounge', label: 'Lounge', icon: 'sofa' };
    const { container } = render(<RoomRow {...baseProps} room={defaultRoom} users={[]} />);
    const count = container.querySelector('.room-row__count');
    expect(count?.textContent).toBe('0/8');
    expect(count?.getAttribute('title')).toBe('0/8');
  });
});

describe('RoomRow switched-off features', () => {
  const quiet: SpaceRoom = { ...room, featuresOff: ['chat', 'reactions'] };

  it('shows one icon per switched-off feature, named in the title', () => {
    const { container } = render(<RoomRow {...baseProps} room={quiet} />);
    const off = container.querySelector('.room-row__off');
    expect(off?.querySelectorAll('svg')).toHaveLength(2);
    expect(off?.getAttribute('title')).toBe('Chat off, Reactions off');
  });

  it('shows nothing when every feature is on, or on the mini rail', () => {
    expect(render(<RoomRow {...baseProps} />).container.querySelector('.room-row__off')).toBeNull();
    expect(render(<RoomRow {...baseProps} room={quiet} mini />).container.querySelector('.room-row__off')).toBeNull();
  });
});

describe('RoomRow in the mini rail', () => {
  // 48px cannot show everyone in the room, so the rail leaves the strip out.
  it('names the tile, carries the count and lock in its tooltip, and has no avatar strip', () => {
    present('a');
    act(() => void joinRoom('duo'));
    lockDuo();
    const { container } = render(<RoomRow {...baseProps} mini users={[inside('a')]} />);
    const main = container.querySelector('.room-row__main')!;
    expect(main.getAttribute('aria-label')).toBe('Duo');
    expect(main.getAttribute('title')).toBe('Duo (2/2), locked · Leave room');
    expect(container.querySelector('.room-row__avatar-strip')).toBeNull();
  });
});

describe('RoomRow after the server refused the connection', () => {
  const refuse = (): void => act(() => writePresence((s) => ({ ...s, status: 'kicked', error: 'Wrong join secret · Ask the Space owner for it' })));

  it('reads as disabled and names the refusal, and a click enters nothing', () => {
    refuse();
    const main = render(<RoomRow {...baseProps} />).container.querySelector('.room-row__main')!;
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(main.getAttribute('title')).toBe('Wrong join secret · Ask the Space owner for it');

    fireEvent.click(main);
    expect(document.querySelector('.room-row__refused')).toBeNull();
  });

  it('names the room beside the refusal on the mini rail', () => {
    refuse();
    const main = render(<RoomRow {...baseProps} mini />).container.querySelector('.room-row__main')!;
    expect(main.getAttribute('title')).toBe('Duo · Wrong join secret · Ask the Space owner for it');
  });

  // Each failed retry leaves the room anyway, so one entered meanwhile would only open the mic.
  it('reads as disabled while retries have slowed, too', () => {
    act(() => writePresence((s) => ({ ...s, status: 'error', error: 'Lost connection to the signaling server. Retrying…' })));
    const main = render(<RoomRow {...baseProps} />).container.querySelector('.room-row__main')!;
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(main.getAttribute('title')).toBe('Lost connection to the signaling server. Retrying…');
  });

  it('is a plain row while connected', () => {
    expect(render(<RoomRow {...baseProps} />).container.querySelector('.room-row__main')!.hasAttribute('aria-disabled')).toBe(false);
  });
});

describe('RoomRow leave tooltip', () => {
  it('names the leave only on the current room', () => {
    const main = (): Element => render(<RoomRow {...baseProps} />).container.querySelector('.room-row__main')!;
    expect(main().getAttribute('title')).toBeNull();
    cleanup();
    act(() => void joinRoom('duo'));
    expect(main().getAttribute('title')).toBe('Leave room');
  });
});

describe('RoomAvatar face', () => {
  it('draws the initial in the ink that reads on the person colour', () => {
    const user = { ...inside('a'), color: '#ffd60a' };
    const { container } = render(<RoomAvatar user={user} active={false} />);
    const face = container.querySelector<HTMLElement>('.room-row__avatar')!;
    expect(face.textContent).toBe('A');
    expect(face.style.color).toBe(contrastInk('#ffd60a'));
  });
});
