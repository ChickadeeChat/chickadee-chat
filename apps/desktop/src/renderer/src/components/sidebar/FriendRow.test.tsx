// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceUser } from '../../hooks/useSpacePresence';

const reached = vi.hoisted(() => ({ reach: { whisperable: false, browsable: false, linkable: false } }));
vi.mock('../../lib/personReach', () => ({ usePersonReach: () => reached.reach }));

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let FriendRow: typeof import('./FriendRow').FriendRow;
let writeSetting: typeof import('../../lib/settings').writeSetting;
let writeSettings: typeof import('../../lib/settings').writeSettings;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ writeSetting, writeSettings } = await import('../../lib/settings'));
  ({ FriendRow } = await import('./FriendRow'));
});

beforeEach(() => {
  reached.reach = { whisperable: false, browsable: false, linkable: false };
});

afterEach(() => {
  cleanup();
  writeSetting('alwaysShowSharedFolderButton', true);
});

const user = (): SpaceUser => ({
  id: 'u1',
  name: 'Ada',
  initial: 'A',
  color: '#ff6700',
  status: 'online',
  where: '',
  statusEmoji: '',
  statusText: '',
  statusGame: false,
  statusOther: '',
});

const actions = (): HTMLElement[] =>
  screen.queryAllByRole('button').filter((button) => button.classList.contains('friend-row__action'));
const hoverOnly = (button: HTMLElement): boolean => button.classList.contains('friend-row__action--hover');

describe('FriendRow actions', () => {
  it('puts send before browse, and keeps browse in view by default', () => {
    reached.reach = { whisperable: false, browsable: true, linkable: true };
    render(<FriendRow user={user()} onSendFile={vi.fn()} />);
    const [send, browse] = actions();
    expect(send.getAttribute('aria-label')).toBe('Send a file to Ada');
    expect(browse.getAttribute('aria-label')).toBe("Browse Ada's shared folder");
    expect(hoverOnly(send)).toBe(true);
    expect(hoverOnly(browse)).toBe(false);
  });

  it('moves browse behind hover when the setting is turned off, with no new props', () => {
    reached.reach = { whisperable: false, browsable: true, linkable: true };
    render(<FriendRow user={user()} onSendFile={vi.fn()} />);
    act(() => writeSetting('alwaysShowSharedFolderButton', false));
    expect(actions().map(hoverOnly)).toEqual([true, true]);
  });

  it('offers browse only for someone sharing with you', () => {
    reached.reach = { whisperable: false, browsable: false, linkable: true };
    render(<FriendRow user={user()} onSendFile={vi.fn()} />);
    expect(actions().map((button) => button.getAttribute('aria-label'))).toEqual(['Send a file to Ada']);
  });

  it('whispers on a row click, but not from its action buttons', () => {
    reached.reach = { whisperable: true, browsable: false, linkable: true };
    const onWhisper = vi.fn();
    const onSendFile = vi.fn();
    const { container } = render(<FriendRow user={user()} onSendFile={onSendFile} onWhisper={onWhisper} />);
    const [send] = actions();
    fireEvent.click(send);
    expect(onSendFile).toHaveBeenCalledWith('u1');
    expect(onWhisper).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('.friend-row__name')!);
    expect(onWhisper).toHaveBeenCalledWith('u1');
  });

  it('is not clickable while they cannot be whispered', () => {
    const { container } = render(<FriendRow user={user()} onWhisper={vi.fn()} />);
    expect(container.querySelector('.friend-row')?.classList.contains('friend-row--whisper')).toBe(false);
  });

  it('renders user name inside friend-row__name-text', () => {
    const { container } = render(<FriendRow user={user()} />);
    const textEl = container.querySelector('.friend-row__name .friend-row__name-text');
    expect(textEl?.textContent).toBe('Ada');
  });

  // The mini rail shows only the avatar, so the row's tooltip carries the rest.
  it('names the user, their role, room and status in the row tooltip', () => {
    const where = { ...user(), where: 'in Lounge', statusEmoji: '🎮', statusText: 'grinding' };
    writeSettings({ spaces: [{ id: 's', name: 'S', ownerId: 'u1', rooms: [] }], activeSpaceId: 's' });
    const { container } = render(<FriendRow user={where} />);
    expect(container.querySelector('.friend-row')?.getAttribute('title')).toBe(
      'Ada (Space Owner), in Lounge\n🎮 grinding',
    );
    cleanup();
    writeSettings({ spaces: [], activeSpaceId: null });
    const plain = render(<FriendRow user={user()} />);
    expect(plain.container.querySelector('.friend-row')?.getAttribute('title')).toBe('Ada');
  });
});
