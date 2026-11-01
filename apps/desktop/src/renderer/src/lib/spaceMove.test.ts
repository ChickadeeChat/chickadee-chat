// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage, SpaceInfo } from '@chickadee/shared';
import { PEER_BOXES, type SeenPeer } from './peerBoxes';
import type { OutboxMessage } from './outbox';

// The settings store reads window.chickadee at module load, so the bridge is stubbed before the dynamic imports.
let move: typeof import('./spaceMove');
let settings: typeof import('./settings');
let room: typeof import('./currentRoom');
let presence: typeof import('./presence');
let modals: typeof import('./modals');
let toasts: typeof import('./toasts');
let subscribeOutbox: typeof import('./outbox').subscribeOutbox;
let crypto_: typeof import('./chatCrypto');
/** The owner's client: its own copy of the module, so its own identity, apart from the one under test. */
let others: typeof import('./chatCrypto');

const ME = 'user-me';
const OWNER = 'user-owner';
const SELF_SESSION = 'peer-me';
const OLD = 'friday-abcde';
const ROOMS = [{ id: 'general', label: 'General', icon: 'hash' }];
const BEFORE: SpaceInfo = { id: 'before-aaaaa', name: 'Before', rooms: [] };
const AFTER: SpaceInfo = { id: 'after-bbbbb', name: 'After', rooms: [] };

let KEY: string;
let BODY: { spaceId: string; spaceKey: string; name: string };
let mine: string;
let eveBox: string;
let OLD_SPACE: SpaceInfo;

const clearHistory = vi.fn();
const sent: OutboxMessage[] = [];
let stop: () => void;

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME }, saveSettings: vi.fn(), chatHistory: { clear: clearHistory } } as unknown as typeof window.chickadee;
  move = await import('./spaceMove');
  settings = await import('./settings');
  room = await import('./currentRoom');
  presence = await import('./presence');
  modals = await import('./modals');
  toasts = await import('./toasts');
  ({ subscribeOutbox } = await import('./outbox'));
  crypto_ = await import('./chatCrypto');
  vi.resetModules();
  others = await import('./chatCrypto');

  KEY = crypto_.newSpaceKey();
  BODY = { spaceId: 'fresh-start-vwxyz', spaceKey: crypto_.newSpaceKey(), name: 'Fresh Start' };
  mine = await crypto_.publishedWhisperKey(KEY, OLD, ME);
  eveBox = await crypto_.sealBytes(await crypto_.spaceLineKey(KEY, OLD), crypto_.peerAad('name', OLD, 'user-eve'), PEER_BOXES.name.encode('Eve')!);
  OLD_SPACE = {
    id: OLD,
    name: 'Friday',
    rooms: ROOMS,
    spaceKey: KEY,
    identityToken: 'token-old',
    ownerId: OWNER,
    pending: ['name'],
    locked: true,
    sharedFoldersOff: true,
    bannedUsers: [{ userId: 'user-eve', nameBox: eveBox }],
    bannerDataUrl: 'data:image/webp;base64,AAA',
  };
});

/** A member as their own client publishes them: their whisper key, which the module under test verifies. */
const seatOwner = async (): Promise<void> => {
  const peer = { id: 'peer-owner', userId: OWNER, displayName: OWNER, status: 'online', whispersOff: false, whisperKey: await others.publishedWhisperKey(KEY, OLD, OWNER) } as SeenPeer;
  presence.writePresence((p) => ({ ...p, status: 'connected', selfId: SELF_SESSION, spacePresence: [{ peer, roomId: null }] }));
};

beforeEach(async () => {
  settings.writeSettings({
    spaces: [BEFORE, OLD_SPACE, AFTER],
    activeSpaceId: OLD,
    removedSpaceIdentityTokens: {},
    sharedFolderSpaces: { [OLD]: 'trusted' },
    whisperThreadPrefs: { [`${OLD}\0a|b`]: { muted: true }, [`${AFTER.id}\0a|b`]: { name: 'kept' } },
  });
  presence.resetPresence();
  await seatOwner();
  room.resetCurrentRoom();
  room.joinRoom('general');
  modals.resetModals();
  toasts.resetToasts();
  clearHistory.mockClear();
  sent.length = 0;
  stop = subscribeOutbox((m) => sent.push(m));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
});

/** The owner's move as the server relays it: sealed by the owner's client, wrapped for this session. */
const moveFrom = async (body: object, userId = OWNER): Promise<Extract<ServerMessage, { type: 'space-moved' }>> => {
  const me = await others.verifiedWhisperKey(KEY, OLD, ME, mine);
  const sealed = await others.sealWhisper(OLD, 'm1', others.moveAad(OLD, 'm1', userId), body, [{ sessionId: SELF_SESSION, key: me!, published: mine }]);
  return { type: 'space-moved', from: 'peer-owner', userId, mid: 'm1', ...sealed };
};

const dropped = (): Promise<void> => vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
const moved = (): Promise<void> => vi.waitFor(() => expect(toasts.readToasts().map((t) => t.text)).toEqual(['Space moved to Fresh Start']));

describe('receiveSpaceMove', () => {
  it('opens the owner\'s sealed move and replaces the Space in place, keeping the room and every carried field', async () => {
    modals.openModal({ kind: 'spaceSettings', spaceId: OLD });
    move.receiveSpaceMove(await moveFrom(BODY));
    await moved();

    const { identityToken: _t, pending: _p, locked: _l, bannedUsers: _b, ...carried } = OLD_SPACE;
    const spaces = settings.readSetting('spaces');
    expect(spaces.map((s) => s.id)).toEqual([BEFORE.id, BODY.spaceId, AFTER.id]);
    expect(spaces[1]).toMatchObject({ ...carried, id: BODY.spaceId, name: BODY.name, spaceKey: BODY.spaceKey });
    expect(settings.readSetting('activeSpaceId')).toBe(BODY.spaceId);
    expect(room.readCurrentRoom()).toBe('general');
    expect(settings.readSetting('removedSpaceIdentityTokens')).toEqual({ [OLD]: 'token-old' });
    expect(settings.readSetting('sharedFolderSpaces')).toEqual({ [BODY.spaceId]: 'trusted' });
    expect(settings.readSetting('whisperThreadPrefs')).toEqual({ [`${BODY.spaceId}\0a|b`]: { muted: true }, [`${AFTER.id}\0a|b`]: { name: 'kept' } });
    expect(move.spaceMovedFrom(BODY.spaceId)).toBe(OLD);
    expect(move.movedAway(OLD)).toBe(true);
    expect(clearHistory).not.toHaveBeenCalled();
    expect(modals.readOpenModal()).toEqual({ kind: 'spaceSettings', spaceId: BODY.spaceId });
  });

  it('seals the banned users\' names again under the new Space id and key', async () => {
    move.receiveSpaceMove(await moveFrom(BODY));
    await moved();

    const [eve] = settings.readSetting('spaces')[1]!.bannedUsers!;
    const bytes = await crypto_.openBytes(await crypto_.spaceLineKey(BODY.spaceKey, BODY.spaceId), crypto_.peerAad('name', BODY.spaceId, 'user-eve'), eve!.nameBox);
    expect(eve!.userId).toBe('user-eve');
    expect(PEER_BOXES.name.decode(bytes!)).toEqual({ displayName: 'Eve' });
  });

  it('drops a body the owner could not have minted, or one naming a Space we already hold', async () => {
    for (const body of [
      {},
      { ...BODY, spaceId: OLD },
      { ...BODY, spaceId: 'Not An Id' },
      { ...BODY, spaceKey: 'short' },
      { ...BODY, name: '   ' },
    ]) {
      vi.mocked(console.warn).mockClear();
      move.receiveSpaceMove(await moveFrom(body));
      await dropped();
      expect(settings.readSetting('activeSpaceId')).toBe(OLD);
    }
    expect(settings.readSetting('spaces').map((s) => s.id)).toEqual([BEFORE.id, OLD, AFTER.id]);
  });

  it('refuses a move naming a Space we already hold', async () => {
    move.receiveSpaceMove(await moveFrom({ ...BODY, spaceId: AFTER.id }));
    // Refused after its names re-seal, which warns nothing: there is no event to wait on.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
    expect(settings.readSetting('spaces').map((s) => s.id)).toEqual([BEFORE.id, OLD, AFTER.id]);
  });

  it('drops a move from a non-owner', async () => {
    move.receiveSpaceMove(await moveFrom(BODY, 'user-bob'));
    await dropped();
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
    expect(settings.readSetting('spaces').map((s) => s.id)).toEqual([BEFORE.id, OLD, AFTER.id]);
  });

  it('drops a move whose Space was left while it opened', async () => {
    const msg = await moveFrom(BODY);
    move.receiveSpaceMove(msg);
    settings.writeSetting('activeSpaceId', AFTER.id);
    await dropped();
    expect(settings.readSetting('spaces').map((s) => s.id)).toEqual([BEFORE.id, OLD, AFTER.id]);
  });
});

describe('moveSpace', () => {
  const own = (): void => settings.writeSetting('spaces', [BEFORE, { ...OLD_SPACE, ownerId: ME }, AFTER]);

  it('sends the sealed move, then moves the owner under the new name', async () => {
    own();
    const ada = { id: 'peer-ada', userId: 'user-ada', displayName: 'ada', status: 'online', whispersOff: false, whisperKey: await others.publishedWhisperKey(KEY, OLD, 'user-ada') } as SeenPeer;
    presence.writePresence((p) => ({ ...p, spacePresence: [{ peer: ada, roomId: null }] }));
    await move.moveSpace('  Fresh Start  ');

    expect(sent).toEqual([{ type: 'move-space', mid: expect.any(String), box: expect.any(String), keys: { 'peer-ada': expect.any(String) } }]);
    const next = settings.readSetting('spaces')[1]!;
    expect(next).toMatchObject({ name: 'Fresh Start', ownerId: ME });
    expect(next.id).toMatch(/^[a-z0-9]{16}$/);
    expect(next.boxes).toBeDefined();
    expect(settings.readSetting('activeSpaceId')).toBe(next.id);
    expect(clearHistory).not.toHaveBeenCalled();
  });

  it('does nothing for a non-owner, a Space not live, or a blank name', async () => {
    await move.moveSpace('Fresh Start');
    own();
    await move.moveSpace(' ');
    presence.writePresence((p) => ({ ...p, status: 'connecting' }));
    await move.moveSpace('Fresh Start');
    expect(sent).toEqual([]);
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
  });

  it('sends nothing when the Space stopped being live while it sealed', async () => {
    own();
    const pending = move.moveSpace('Fresh Start');
    presence.writePresence((p) => ({ ...p, status: 'connecting' }));
    await pending;
    expect(sent).toEqual([]);
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
  });
});
