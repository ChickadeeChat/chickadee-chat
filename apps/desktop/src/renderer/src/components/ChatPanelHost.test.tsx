// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Peer, SpacePresence } from '@chickadee/shared';
import type { ChatIdentity } from '../lib/chatTypes';
import type { Chat } from '../hooks/useChat';
import type { Soundboard } from '../hooks/useSoundboard';
import { resetPresence, writePresence } from '../lib/presence';
import { writeSettings } from '../lib/settings';
import { ChatPanelHost } from './ChatPanelHost';

let seen: Map<string, ChatIdentity> | null = null;
vi.mock('./ChatPanel', () => ({
  ChatPanel: (p: { identities: Map<string, ChatIdentity> }) => {
    seen = p.identities;
    return null;
  },
}));

const chat = {
  channel: 'space',
  space: { messages: [], unread: 0 },
  room: { messages: [], unread: 0 },
  whispers: { openThread: null, threads: [], lastReceived: null, unread: 0 },
  setChannel: vi.fn(),
} as unknown as Chat;
const soundboard = { availability: {}, triggerClip: vi.fn(), subscribeRests: vi.fn(), block: null } as unknown as Soundboard;

const member = (over: Partial<Peer> = {}): SpacePresence => ({
  peer: { id: 'sess-a', userId: 'a', displayName: 'Ada', speaking: false, status: 'online', ...over } as Peer,
  roomId: null,
});
const show = (...m: SpacePresence[]): void => act(() => writePresence((s) => ({ ...s, spacePresence: m })));

beforeEach(() => {
  seen = null;
  resetPresence();
  writeSettings({ displayName: 'Me', spaces: [{ id: 's', name: 'S', ownerId: 'a', rooms: [] }], activeSpaceId: 's' });
});
afterEach(cleanup);

describe('ChatPanelHost identities', () => {
  it('rebuilds on a rename, keeps its identity through a speaking edge, and crowns the owner', () => {
    show(member());
    render(<ChatPanelHost chat={chat} whisperCandidates={[]} soundboard={soundboard} embedded={false} onStartDrag={vi.fn()} onOpenSettings={vi.fn()} />);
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
