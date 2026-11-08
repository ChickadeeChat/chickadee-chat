// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOMEONE, type SeenPeer, type SeenSpacePresence } from '../lib/peerBoxes';
import type { ChatIdentity } from '../lib/chatTypes';
import type { Chat } from '../hooks/useChat';
import type { Soundboard } from '../hooks/useSoundboard';
import { resetPresence, writePresence } from '../lib/presence';
import { writeSettings } from '../lib/settings';
import { joinRoom, resetCurrentRoom } from '../lib/currentRoom';
import type { SpaceRoom } from '@chickadee/shared';
import { ChatPanelHost } from './ChatPanelHost';

let seen: Map<string, ChatIdentity> | null = null;
let seenNames: string[] = [];
let mounts = 0;
vi.mock('./ChatPanel', async () => {
  const { useEffect } = await import('react');
  return {
    ChatPanel: (p: { identities: Map<string, ChatIdentity>; target: { memberNames: string[] } }) => {
      seen = p.identities;
      seenNames = p.target.memberNames;
      useEffect(() => {
        mounts += 1;
      }, []);
      return null;
    },
  };
});

const chat = {
  channel: 'space',
  space: { messages: [], unread: 0 },
  room: { messages: [], unread: 0 },
  whispers: { openThread: null, threads: [], lastReceived: null, unread: 0 },
  setChannel: vi.fn(),
} as unknown as Chat;
const soundboard = { availability: {}, triggerClip: vi.fn(), subscribeRests: vi.fn(), block: null } as unknown as Soundboard;

const member = (over: Partial<SeenPeer> = {}): SeenSpacePresence => ({
  peer: { id: 'sess-a', userId: 'a', displayName: 'Ada', speaking: false, status: 'online', ...over } as SeenPeer,
  roomId: null,
});
const show = (...m: SeenSpacePresence[]): void => act(() => writePresence((s) => ({ ...s, spacePresence: m })));

beforeEach(() => {
  seen = null;
  mounts = 0;
  resetPresence();
  writeSettings({ displayName: 'Me', spaces: [{ id: 's', name: 'S', ownerId: 'a', rooms: [] }], activeSpaceId: 's' });
});
afterEach(() => {
  cleanup();
  resetCurrentRoom();
});

describe('ChatPanelHost room switch', () => {
  it('mounts a fresh panel in the next room, so its history does not animate in and nothing of the last room carries over', () => {
    const rooms = [{ id: 'room-a', label: 'A' }, { id: 'room-b', label: 'B' }] as SpaceRoom[];
    writeSettings({ spaces: [{ id: 's', name: 'S', ownerId: 'a', rooms }] });
    act(() => void joinRoom('room-a'));
    render(<ChatPanelHost chat={{ ...chat, channel: 'room' } as Chat} whisperCandidates={[]} soundboard={soundboard} embedded={false} onStartDrag={vi.fn()} />);
    expect(mounts).toBe(1);

    act(() => void joinRoom('room-b'));
    expect(mounts).toBe(2);
  });
});

describe('ChatPanelHost identities', () => {
  it('rebuilds on a rename, keeps its identity through a speaking edge, and crowns the owner', () => {
    show(member());
    render(<ChatPanelHost chat={chat} whisperCandidates={[]} soundboard={soundboard} embedded={false} onStartDrag={vi.fn()} />);
    const first = seen!;
    expect(first.get('a')).toMatchObject({ name: 'Ada', role: 'owner' });
    expect(first.get('a')?.role).toBe('owner');
    expect([...first.values()].some((i) => i.name === 'Me')).toBe(true);

    show(member({ speaking: true }));
    expect(seen).toBe(first);

    show(member({ displayName: 'Ada L' }));
    expect(seen).not.toBe(first);
    expect(seen!.get('a')?.name).toBe('Ada L');
  });
});

describe('ChatPanelHost mention names', () => {
  it('leaves out a live member whose name has not opened', () => {
    show(member({ id: 'sess-b', userId: 'b', displayName: SOMEONE }), member());
    render(<ChatPanelHost chat={chat} whisperCandidates={[]} soundboard={soundboard} embedded={false} onStartDrag={vi.fn()} />);
    expect(seenNames).toEqual(['Ada']);
  });
});
