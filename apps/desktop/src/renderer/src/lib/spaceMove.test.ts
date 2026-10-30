// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage, SpaceInfo } from '@chickadee/shared';
import type { OutboxMessage } from './outbox';

const cipher = vi.hoisted(() => ({
  openSpaceMove: vi.fn(),
  sealSpaceMove: vi.fn(),
  resealNames: vi.fn(async (people: { userId: string; nameBox: string }[]) => people.map((p) => ({ ...p, nameBox: `resealed:${p.userId}` }))),
  sealSpaceRecord: vi.fn(async () => {}),
}));
vi.mock('./spaceCipher', () => cipher);

// The settings store reads window.chickadee at module load, so the bridge is stubbed before the dynamic imports.
let move: typeof import('./spaceMove');
let settings: typeof import('./settings');
let room: typeof import('./currentRoom');
let presence: typeof import('./presence');
let modals: typeof import('./modals');
let toasts: typeof import('./toasts');
let subscribeOutbox: typeof import('./outbox').subscribeOutbox;

const ME = 'user-me';
const OLD = 'friday-abcde';
const ROOMS = [{ id: 'general', label: 'General', icon: 'hash' }];
const KEY = 'K'.repeat(43);
const NEW_KEY = 'N'.repeat(43);
const BODY = { spaceId: 'fresh-start-vwxyz', spaceKey: NEW_KEY, name: 'Fresh Start' };
const OLD_SPACE: SpaceInfo = {
  id: OLD,
  name: 'Friday',
  rooms: ROOMS,
  spaceKey: KEY,
  identityToken: 'token-old',
  ownerId: ME,
  pending: ['name'],
  locked: true,
  sharedFoldersOff: true,
  bannedUsers: [{ userId: 'user-eve', nameBox: '' }],
  bannerDataUrl: 'data:image/webp;base64,AAA',
};
const BEFORE: SpaceInfo = { id: 'before-aaaaa', name: 'Before', rooms: [] };
const AFTER: SpaceInfo = { id: 'after-bbbbb', name: 'After', rooms: [] };
const MOVED: Extract<ServerMessage, { type: 'space-moved' }> = { type: 'space-moved', from: 'peer-owner', userId: ME, mid: 'm1', box: 'box', keys: {} };

const sent: OutboxMessage[] = [];
let stop: () => void;

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  move = await import('./spaceMove');
  settings = await import('./settings');
  room = await import('./currentRoom');
  presence = await import('./presence');
  modals = await import('./modals');
  toasts = await import('./toasts');
  ({ subscribeOutbox } = await import('./outbox'));
});

beforeEach(() => {
  settings.writeSettings({
    spaces: [BEFORE, OLD_SPACE, AFTER],
    activeSpaceId: OLD,
    removedSpaceIdentityTokens: {},
    sharedFolderSpaces: { [OLD]: 'trusted' },
    whisperThreadPrefs: { [`${OLD}\0a|b`]: { muted: true }, [`${AFTER.id}\0a|b`]: { name: 'kept' } },
  });
  presence.resetPresence();
  presence.writePresence((p) => ({ ...p, status: 'connected' }));
  room.resetCurrentRoom();
  room.joinRoom('general');
  modals.resetModals();
  toasts.resetToasts();
  sent.length = 0;
  stop = subscribeOutbox((m) => sent.push(m));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  cipher.openSpaceMove.mockReset();
  cipher.sealSpaceMove.mockReset();
});

const receive = async (body: unknown): Promise<void> => {
  cipher.openSpaceMove.mockResolvedValue(body);
  move.receiveSpaceMove(MOVED);
  await vi.waitFor(() => expect(cipher.openSpaceMove).toHaveBeenCalled());
  // The move re-seals the ban list before it switches.
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('receiveSpaceMove', () => {
  it('replaces the Space in place and moves there, keeping the room and every carried field', async () => {
    modals.openModal({ kind: 'spaceSettings', spaceId: OLD });
    await receive(BODY);

    const { identityToken: _t, pending: _p, locked: _l, ...carried } = OLD_SPACE;
    expect(settings.readSetting('spaces')).toEqual([
      BEFORE,
      { ...carried, id: BODY.spaceId, name: BODY.name, spaceKey: NEW_KEY, bannedUsers: [{ userId: 'user-eve', nameBox: 'resealed:user-eve' }] },
      AFTER,
    ]);
    expect(cipher.resealNames).toHaveBeenCalledWith(OLD_SPACE.bannedUsers, { spaceId: OLD, spaceKey: KEY }, BODY);
    expect(settings.readSetting('activeSpaceId')).toBe(BODY.spaceId);
    expect(room.readCurrentRoom()).toBe('general');
    expect(settings.readSetting('removedSpaceIdentityTokens')).toEqual({ [OLD]: 'token-old' });
    expect(settings.readSetting('sharedFolderSpaces')).toEqual({ [BODY.spaceId]: 'trusted' });
    expect(settings.readSetting('whisperThreadPrefs')).toEqual({ [`${BODY.spaceId}\0a|b`]: { muted: true }, [`${AFTER.id}\0a|b`]: { name: 'kept' } });
    expect(move.spaceMovedFrom(BODY.spaceId)).toBe(OLD);
    expect(modals.readOpenModal()).toEqual({ kind: 'spaceSettings', spaceId: BODY.spaceId });
    expect(toasts.readToasts().map((t) => t.text)).toEqual(['Space moved to Fresh Start']);
  });

  it('drops a body the owner could not have minted, or one naming a Space we already hold', async () => {
    for (const body of [
      null,
      { ...BODY, spaceId: OLD },
      { ...BODY, spaceId: 'Not An Id' },
      { ...BODY, spaceKey: 'short' },
      { ...BODY, name: '   ' },
      { ...BODY, spaceId: AFTER.id },
    ]) {
      await receive(body);
      expect(settings.readSetting('activeSpaceId')).toBe(OLD);
    }
    expect(settings.readSetting('spaces')).toEqual([BEFORE, OLD_SPACE, AFTER]);
  });

  it('drops a move whose Space was left while it opened', async () => {
    let open!: (body: unknown) => void;
    cipher.openSpaceMove.mockReturnValue(new Promise((resolve) => (open = resolve)));
    move.receiveSpaceMove(MOVED);
    settings.writeSetting('activeSpaceId', AFTER.id);
    open(BODY);
    await Promise.resolve();
    await Promise.resolve();
    expect(settings.readSetting('spaces')).toEqual([BEFORE, OLD_SPACE, AFTER]);
  });
});

describe('moveSpace', () => {
  it('sends the sealed move, then moves the owner under the new name', async () => {
    cipher.sealSpaceMove.mockResolvedValue({ box: 'box', keys: { 'peer-bob': 'wrapped' } });
    await move.moveSpace('  Fresh Start  ');

    const [mid, body] = cipher.sealSpaceMove.mock.calls[0]! as [string, typeof BODY];
    expect(body.name).toBe('Fresh Start');
    expect(body.spaceId).toMatch(/^[a-z0-9]{16}$/);
    expect(cipher.sealSpaceRecord).toHaveBeenCalledWith(body.spaceId);
    expect(sent).toEqual([{ type: 'move-space', mid, box: 'box', keys: { 'peer-bob': 'wrapped' } }]);
    expect(settings.readSetting('activeSpaceId')).toBe(body.spaceId);
    expect(settings.readSetting('spaces')[1]).toMatchObject({ id: body.spaceId, name: 'Fresh Start', spaceKey: body.spaceKey, ownerId: ME });
  });

  it('does nothing for a non-owner, a Space not live, or a blank name', async () => {
    settings.writeSetting('spaces', [BEFORE, { ...OLD_SPACE, ownerId: 'user-ada' }, AFTER]);
    await move.moveSpace('Fresh Start');
    settings.writeSetting('spaces', [BEFORE, OLD_SPACE, AFTER]);
    await move.moveSpace(' ');
    presence.writePresence((p) => ({ ...p, status: 'connecting' }));
    await move.moveSpace('Fresh Start');
    expect(cipher.sealSpaceMove).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('sends nothing when the Space stopped being live while it sealed', async () => {
    cipher.sealSpaceMove.mockImplementation(async () => {
      presence.writePresence((p) => ({ ...p, status: 'connecting' }));
      return { box: 'box', keys: {} };
    });
    await move.moveSpace('Fresh Start');
    expect(sent).toEqual([]);
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
  });
});
