// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSpaceKey } from './chatCrypto';
import { ownerStatement, type SpaceRoom, type SpaceInfo } from '@chickadee/shared';
import { signedBy } from './identity';
import { newIdentity } from './testIdentity';
import { resetPresence, writePresence } from './presence';
import type { ConnectionStatus } from '../hooks/useSignaling';
import type { OutboxMessage } from './outbox';
import type { LocalSignalingStatus } from '../../../ipc/channels';

// Only the probe is faked: it opens a real socket.
type Verified = { result: 'exists' | 'unreachable'; found: string[] };
const verify = vi.hoisted(() => vi.fn<(spaceId: string, urls: readonly string[], secret?: string) => Promise<Verified>>());
vi.mock('./verifySpace', () => ({ verifySpace: verify }));

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports (jsdom's localStorage is unusable here).
let spaces: typeof import('./spaces');
let subscribeOutbox: typeof import('./outbox').subscribeOutbox;
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;
let onSettingChange: typeof import('./settings').onSettingChange;
let patchSpace: typeof import('./spaceRecord').patchSpace;
let joinRoom: typeof import('./currentRoom').joinRoom;
let readCurrentRoom: typeof import('./currentRoom').readCurrentRoom;
let resetCurrentRoom: typeof import('./currentRoom').resetCurrentRoom;
let readToasts: typeof import('./toasts').readToasts;
let resetToasts: typeof import('./toasts').resetToasts;

const clearHistory = vi.fn();
const RUNNING: LocalSignalingStatus = { running: true, port: 28_081, urls: ['ws://192.168.1.5:28081'], error: null, reach: 'off', ipv6: null };
let hostStatus = RUNNING;
const order: string[] = [];

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings: vi.fn(),
    chatHistory: { clear: clearHistory },
    localSignaling: { status: async () => { order.push('status'); return hostStatus; }, onStatus: () => () => {}, claimServedRecords: async () => [], onServedSnapshots: () => () => {} },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  spaces = await import('./spaces');
  ({ subscribeOutbox } = await import('./outbox'));
  ({ readSetting, writeSetting, onSettingChange } = await import('./settings'));
  ({ patchSpace } = await import('./spaceRecord'));
  ({ joinRoom, readCurrentRoom, resetCurrentRoom } = await import('./currentRoom'));
  ({ readToasts, resetToasts } = await import('./toasts'));
});

const OFFER = 'Friends can join while Chickadee runs';
const offered = (): boolean => readToasts().some((t) => t.text === OFFER);

const ROOMS: SpaceRoom[] = [
  { id: 'general', label: 'General', icon: 'hash' },
  { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
];
const OTHER: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };
const BANNER = 'data:image/webp;base64,AAA';
const KEY = newSpaceKey();

const sent: OutboxMessage[] = [];
let stop: () => void;

const connect = (status: ConnectionStatus = 'connected'): void => writePresence((s) => ({ ...s, status }));
const stored = (id = 'space-1'): SpaceInfo => readSetting('spaces').find((s) => s.id === id)!;

beforeEach(() => {
  resetPresence();
  connect();
  resetCurrentRoom();
  writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: ROOMS, spaceKey: KEY }, OTHER]);
  writeSetting('activeSpaceId', 'space-1');
  writeSetting('launchOnStartup', false);
  resetToasts();
  clearHistory.mockClear();
  verify.mockReset().mockImplementation(async (_id, urls) => ({ result: 'exists', found: [...urls] }));
  hostStatus = RUNNING;
  order.length = 0;
  sent.length = 0;
  stop = subscribeOutbox((m) => sent.push(m));
});
afterEach(() => stop());

describe('isSpaceLive', () => {
  it('is true only while connected AND that Space is the active one', () => {
    expect(spaces.isSpaceLive('space-1')).toBe(true);
    expect(spaces.isSpaceLive(OTHER.id)).toBe(false);

    connect('reconnecting');
    expect(spaces.isSpaceLive('space-1')).toBe(false);
  });
});

describe('editSpace: the record decides what is sent', () => {
  it('sends a rename to the Space it is connected to once sealed, and holds one for any other', async () => {
    spaces.editSpace('space-1', { name: 'Den' });
    await vi.waitFor(() => expect(sent).toEqual([{ type: 'rename-space', spaceId: 'space-1', box: stored().boxes!.name }]));
    expect(stored()).not.toHaveProperty('pending');

    sent.length = 0;
    spaces.editSpace(OTHER.id, { name: 'Cellar' });
    expect(sent).toEqual([]);
    expect(stored(OTHER.id)).toMatchObject({ name: 'Cellar', pending: ['name'] });
  });

  it('holds a rename made while not connected', () => {
    connect('reconnecting');
    spaces.editSpace('space-1', { name: 'Den' });

    expect(sent).toEqual([]);
    expect(stored()).toMatchObject({ name: 'Den', pending: ['name'] });
  });

  it('holds a rename made on a PC backup host, which takes no unsigned write', () => {
    writePresence((s) => ({ ...s, usingFallback: true, endpoint: `wss://192.168.2.5:1/?fp=${'A'.repeat(43)}` }));
    spaces.editSpace('space-1', { name: 'Den' });

    expect(sent).toEqual([]);
    expect(stored()).toMatchObject({ name: 'Den', pending: ['name'] });
  });

  it('holds a banner set for a Space it is not connected to', () => {
    spaces.editSpace(OTHER.id, { bannerDataUrl: BANNER });

    expect(sent).toEqual([]);
    expect(stored(OTHER.id)).toMatchObject({ bannerDataUrl: BANNER, pending: ['bannerDataUrl'] });
  });

  it('saves this machine\'s connection settings without sending anything', () => {
    spaces.editSpace('space-1', { joinSecret: 'shh' });

    expect(stored()).toMatchObject({ joinSecret: 'shh' });
    expect(sent).toEqual([]);
  });
});

describe('spaceEndpoint', () => {
  it('is loopback over wss on the port for a hosted Space, naming its certificate, even before a port is chosen', () => {
    const fp = 'F'.repeat(43);
    writeSetting('hostTls', { cert: 'CERT', key: 'KEY', fp });
    expect(spaces.spaceEndpoint({ hosted: true }, 28_081)).toBe(`wss://127.0.0.1:28081/?fp=${fp}`);
    expect(spaces.spaceEndpoint({ hosted: true }, 0)).toBe(`wss://127.0.0.1:0/?fp=${fp}`);
  });

  it('is the pin for an unhosted Space', () => {
    expect(spaces.spaceEndpoint({ customSignalingUrl: 'ws://own' }, 28_081)).toBe('ws://own');
    expect(spaces.spaceEndpoint({})).toBeUndefined();
    expect(spaces.spaceEndpoint(undefined)).toBeUndefined();
  });
});

describe('homeOf', () => {
  const fp = 'F'.repeat(43);
  const boxFp = 'A'.repeat(43);
  const box = [`wss://203.0.113.7:28080/?fp=${boxFp}`, `wss://192.168.1.7:28080/?fp=${boxFp}`];
  const hosts = (...fps: string[]) => ({ gen: 0, rev: 1, hosts: fps.map((f) => ({ userId: f.slice(0, 1).repeat(43), fp: f })), bans: [], switches: {}, sig: 's'.repeat(86) });

  it("is the pin's host while the Space has no ledger, loopback for a hosted one", () => {
    writeSetting('hostTls', { cert: 'CERT', key: 'KEY', fp });
    writeSetting('hostPort', 28_081);
    expect(spaces.homeOf({ id: 's', name: 'S', rooms: [], customSignalingUrl: 'ws://own', fallbackSignalingUrls: box })).toBe('ws://own');
    expect(spaces.homeOf({ id: 's', name: 'S', rooms: [], hosted: true, fallbackSignalingUrls: box })).toBe(`wss://127.0.0.1:28081/?fp=${fp}`);
    expect(spaces.homeOf(undefined)).toBe('');
  });

  it('is the first address of the host the ledger ranks first', () => {
    writeSetting('hostTls', { cert: 'CERT', key: 'KEY', fp });
    writeSetting('hostPort', 28_081);
    const own = `wss://198.51.100.9:28080/?fp=${fp}`;
    expect(spaces.homeOf({ id: 's', name: 'S', rooms: [], hosted: true, fallbackSignalingUrls: [own, ...box], ledger: hosts(boxFp, fp) })).toBe(box[0]);
    expect(spaces.homeOf({ id: 's', name: 'S', rooms: [], hosted: true, fallbackSignalingUrls: [own, ...box], ledger: hosts(fp, boxFp) })).toBe(`wss://127.0.0.1:28081/?fp=${fp}`);
  });
});

describe('ownHostOnLoopback', () => {
  it("replaces this PC's own addresses with one loopback address, in place, and keeps every other", () => {
    const fp = 'F'.repeat(43);
    const other = `wss://203.0.113.7:28080/?fp=${'A'.repeat(43)}`;
    writeSetting('hostTls', { cert: 'CERT', key: 'KEY', fp });
    writeSetting('hostPort', 28_081);
    const own = (ip: string) => `wss://${ip}:28080/?fp=${fp}`;
    expect(spaces.ownHostOnLoopback([other, own('198.51.100.9'), own('192.168.1.9')])).toEqual([other, `wss://127.0.0.1:28081/?fp=${fp}`]);
    expect(spaces.ownHostOnLoopback([other])).toEqual([other]);
  });
});

describe('where a Space lives is one choice', () => {
  it('hosting here clears the pin', () => {
    patchSpace('space-1', { customSignalingUrl: 'ws://own' });
    spaces.setSpaceServer('space-1', 'here');
    expect(stored()).toMatchObject({ hosted: true });
    expect(stored()).not.toHaveProperty('customSignalingUrl');
  });

  it('a server clears hosting, and an empty one leaves no pin', () => {
    spaces.setSpaceServer('space-1', 'here');
    spaces.setSpaceServer('space-1', ' ws://own ');
    expect(stored().customSignalingUrl).toBe('ws://own');
    expect(stored()).not.toHaveProperty('hosted');
    spaces.setSpaceServer('space-1', 'here');
    spaces.setSpaceServer('space-1', '');
    expect(stored()).toMatchObject({ customSignalingUrl: '' });
    expect(stored()).not.toHaveProperty('hosted');
  });

  it('offers launch on startup when hosting here, not when pinning a server', () => {
    spaces.setSpaceServer('space-1', 'ws://x');
    expect(offered()).toBe(false);
    spaces.setSpaceServer('space-1', 'here');
    expect(offered()).toBe(true);
  });

  it('an edit to anything else keeps hosting', async () => {
    spaces.setSpaceServer('space-1', 'here');
    spaces.editSpace('space-1', { name: 'Den' });
    expect(stored().hosted).toBe(true);
    // The live rename goes out once sealed; awaited here so it cannot land in a later test's outbox.
    await vi.waitFor(() => expect(sent).toEqual([{ type: 'rename-space', spaceId: 'space-1', box: stored().boxes!.name }]));
  });
});

describe('whereItLives', () => {
  const SERVERS = [{ name: 'Alpha', url: 'wss://alpha.example', backups: [] as string[] }];

  it('reads a listed pin as community, an unlisted one as custom, and no address as none', () => {
    expect(spaces.whereItLives({ customSignalingUrl: 'wss://alpha.example/' }, SERVERS)).toBe('community');
    expect(spaces.whereItLives({ customSignalingUrl: 'wss://own.example' }, SERVERS)).toBe('custom');
    expect(spaces.whereItLives({ customSignalingUrl: 'wss://alpha.example' }, null)).toBeUndefined();
    expect(spaces.whereItLives({ customSignalingUrl: 'wss://alpha.example' })).toBeUndefined();
    expect(spaces.whereItLives({})).toBe('none');
    expect(spaces.whereItLives({ customSignalingUrl: '' }, SERVERS)).toBe('none');
    expect(spaces.whereItLives({ hosted: true }, SERVERS)).toBe('here');
  });
});

describe('claimOwnership', () => {
  it('claims only the Space it is connected to', () => {
    spaces.claimOwnership(OTHER.id);
    expect(sent).toEqual([]);

    spaces.claimOwnership('space-1');
    expect(sent).toEqual([{ type: 'claim-ownership' }]);
  });
});

describe('reorderSpace', () => {
  it('moves a Space in the stored order without sending anything or switching', () => {
    spaces.reorderSpace(OTHER.id, 'space-1');

    expect(readSetting('spaces').map((s) => s.id)).toEqual(['space-2', 'space-1']);
    expect(readSetting('activeSpaceId')).toBe('space-1');
    expect(sent).toEqual([]);
  });
});

describe('rekeySpaceSettings', () => {
  it('moves the shared-folder audience and the whisper thread prefs to the new id, leaving no old key', () => {
    writeSetting('sharedFolderSpaces', { 'space-1': 'trusted', 'space-2': 'trusted' });
    writeSetting('whisperThreadPrefs', { 'space-1\0a|b': { muted: true }, 'space-2\0a|b': { name: 'kept' } });

    spaces.rekeySpaceSettings('space-1', 'space-9');

    expect(readSetting('sharedFolderSpaces')).toEqual({ 'space-9': 'trusted', 'space-2': 'trusted' });
    expect(readSetting('whisperThreadPrefs')).toEqual({ 'space-9\0a|b': { muted: true }, 'space-2\0a|b': { name: 'kept' } });
  });
});

describe('transferOwnership', () => {
  it("signs the hand-over for the record's next generation", async () => {
    const me = await newIdentity();
    writeSetting('userId', me.userId);
    writeSetting('identitySeed', me.seed);
    try {
      writeSetting('spaces', [{ id: 'space-1', name: 'Lounge', rooms: [], ownerId: me.userId, ownerChain: [{ gen: 2, ownerId: me.userId, sig: 's'.repeat(86) }] }]);
      writeSetting('activeSpaceId', 'space-1');
      await spaces.transferOwnership('u-2');
      expect(sent).toEqual([{ type: 'transfer-ownership', toUserId: 'u-2', sig: expect.any(String) }]);
      expect(await signedBy(me.userId, ownerStatement('space-1', 3, 'u-2'), (sent[0] as { sig: string }).sig)).toBe(true);
    } finally {
      writeSetting('userId', 'u-test');
    }
  });
});

describe('the owner\'s backup list', () => {
  it('reaches an outbox subscriber', () => {
    spaces.saveSpaceFallbacks(['wss://backup.example']);

    expect(sent).toEqual([{ type: 'set-space-fallbacks', urls: ['wss://backup.example'] }]);
  });
});

/**
 * Joining opens a socket and rebuilds the mesh, so it has to stay something the
 * user does deliberately: leaving the active Space lands in the no-Space state
 * even when others remain, rather than dropping them into the next one along.
 */
describe('deleteSpace', () => {
  it('leaves the active Space, and its room, without joining the survivor', () => {
    joinRoom('general');

    spaces.deleteSpace('space-1');

    expect(readSetting('activeSpaceId')).toBeNull();
    expect(readCurrentRoom()).toBeNull();
    // Still there to be picked from the space menu: a no-Space state, not an empty one.
    expect(readSetting('spaces').map((s) => s.id)).toEqual(['space-2']);
  });

  it('leaves the last Space the same way', () => {
    spaces.deleteSpace('space-2');
    spaces.deleteSpace('space-1');

    expect(readSetting('activeSpaceId')).toBeNull();
    expect(readSetting('spaces')).toEqual([]);
  });

  it('deleting a Space we are not in leaves the active one alone', () => {
    spaces.deleteSpace('space-2');

    expect(readSetting('activeSpaceId')).toBe('space-1');
    expect(stored().rooms).toEqual(ROOMS);
  });

  it('forgets what this device keeps for the Space', () => {
    writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: ROOMS, spaceKey: KEY }, OTHER]);
    writeSetting('sharedFolderSpaces', { 'space-1': 'trusted', 'space-2': 'trusted' });
    writeSetting('whisperThreadPrefs', { 'space-1\0a|b': { muted: true }, 'space-10\0a|b': { muted: true }, 'space-2\0a|b': { muted: true } });

    spaces.deleteSpace('space-1');

    expect(readSetting('sharedFolderSpaces')).toEqual({ 'space-2': 'trusted' });
    expect(Object.keys(readSetting('whisperThreadPrefs'))).toEqual(['space-10\0a|b', 'space-2\0a|b']);
    expect(clearHistory).toHaveBeenCalledExactlyOnceWith({ spaceId: 'space-1' });
  });

  it('keeps the saved logs when told the move will re-key them', () => {
    spaces.deleteSpace('space-1', { keepHistory: true });

    expect(clearHistory).not.toHaveBeenCalled();
  });

  it('Disconnect leaves the active Space and its room but keeps the Space', () => {
    joinRoom('general');

    spaces.switchSpace(null);

    expect(readSetting('activeSpaceId')).toBeNull();
    expect(readCurrentRoom()).toBeNull();
    expect(readSetting('spaces').map((s) => s.id)).toEqual(['space-1', 'space-2']);
  });

  it('a switch that keeps the room sends nothing on the old socket and lands the next join in it', () => {
    joinRoom('general');
    sent.length = 0;

    spaces.switchSpace('space-2', { keepRoom: true });

    expect(readSetting('activeSpaceId')).toBe('space-2');
    expect(readCurrentRoom()).toBe('general');
    expect(sent).toEqual([]);
  });
});

describe('addSpace', () => {
  it("resets the active Space's owner pin on a pasted code, only while a server names an owner it cannot follow", async () => {
    const OWNER = 'o'.repeat(43);
    writeSetting('spaces', [{ id: 'space-1', name: 'Lounge', rooms: [], ownerId: OWNER, ownerChain: [{ gen: 1, ownerId: OWNER, sig: 's'.repeat(86) }] }]);
    writeSetting('activeSpaceId', 'space-1');
    await spaces.addSpace({ action: 'join', code: 'space-1' });
    expect(stored().ownerId).toBe(OWNER);

    writePresence((s) => ({ ...s, ownerMismatch: true }));
    await spaces.addSpace({ action: 'join', code: 'space-1' });
    expect(stored().ownerId).toBeUndefined();
    expect(stored().ownerChain).toBeUndefined();
  });

  it('keeps a change made while it awaits verifySpace', async () => {
    let resolve!: (r: Verified) => void;
    verify.mockImplementation(() => new Promise<Verified>((r) => { resolve = r; }));

    const adding = spaces.addSpace({ action: 'join', code: 'space-new', customSignalingUrl: 'ws://typed:1' });
    patchSpace('space-1', { bannerDataUrl: BANNER });
    resolve({ result: 'exists', found: [] });
    await adding;

    expect(stored().bannerDataUrl).toBe(BANNER);
    expect(readSetting('activeSpaceId')).toBe('space-new');
  });

  it('creates under a random id with every field sealed before it joins', async () => {
    await spaces.addSpace({ action: 'create', name: 'Den', server: 'ws://den:1' });

    const id = readSetting('activeSpaceId')!;
    expect(id).toMatch(/^[a-z0-9]{16}$/);
    const space = stored(id);
    expect(space).toMatchObject({ name: 'Den', ownerId: 'u-test' });
    expect(space.boxes?.name).toBeTruthy();
    expect(space.rooms.length).toBeGreaterThan(0);
    expect(space.rooms.every((r) => r.box)).toBe(true);
  });

  it('hosts a created Space here, awaiting the host before it becomes the active Space', async () => {
    const stopWatching = onSettingChange('activeSpaceId', () => void order.push('switch'));

    expect(await spaces.addSpace({ action: 'create', name: 'Den', server: 'here' })).toEqual({ ok: true });
    stopWatching();

    const id = readSetting('activeSpaceId')!;
    expect(stored(id)).toMatchObject({ name: 'Den', hosted: true });
    expect(stored(id).customSignalingUrl).toBeUndefined();
    expect(order).toEqual(['status', 'switch']);
    expect(offered()).toBe(true);
  });

  it('pins a typed server instead of hosting', async () => {
    await spaces.addSpace({ action: 'create', name: 'Den', server: ' ws://typed:1 ' });

    const space = stored(readSetting('activeSpaceId')!);
    expect(space.customSignalingUrl).toBe('ws://typed:1');
    expect(space).not.toHaveProperty('hosted');
    expect(space).not.toHaveProperty('fallbackSignalingUrls');
    expect(order).toEqual([]);
  });

  it('stores a Community pick with its address and backups', async () => {
    await spaces.addSpace({ action: 'create', name: 'Den', server: 'wss://alpha.example', backups: ['wss://beta.example'] });

    const space = stored(readSetting('activeSpaceId')!);
    expect(space).toMatchObject({ customSignalingUrl: 'wss://alpha.example', fallbackSignalingUrls: ['wss://beta.example'] });
    expect(space).not.toHaveProperty('hosted');
  });

  it('removes a hosted Space the host could not start, leaving the active Space alone', async () => {
    hostStatus = { running: false, port: null, urls: [], error: 'busy', reach: 'off', ipv6: null };

    expect(await spaces.addSpace({ action: 'create', name: 'Den', server: 'here' })).toEqual({ ok: false, reason: 'host-failed' });

    expect(readSetting('spaces').map((s) => s.id)).toEqual(['space-1', 'space-2']);
    expect(readSetting('activeSpaceId')).toBe('space-1');
    expect(offered()).toBe(false);
  });

  it('leaves an unhosted create as it was', async () => {
    await spaces.addSpace({ action: 'create', name: 'Den', server: 'ws://den:1' });
    expect(offered()).toBe(false);

    const space = stored(readSetting('activeSpaceId')!);
    expect(space).not.toHaveProperty('hosted');
    expect(order).toEqual([]);
  });

  // A paste that kept only the key half would otherwise close the dialog with nothing added.
  it('refuses a code with no Space id in it, asking no server', async () => {
    const before = readSetting('spaces');

    expect(await spaces.addSpace({ action: 'join', code: `#${KEY}` })).toEqual({ ok: false, reason: 'not-found' });

    expect(verify).not.toHaveBeenCalled();
    expect(readSetting('spaces')).toEqual(before);
  });

  it("joins through the server a code names, unless the dialog names one", async () => {
    await spaces.addSpace({ action: 'join', code: 'space-new##wss://code.example.com' });
    expect(stored('space-new').customSignalingUrl).toBe('wss://code.example.com');
    expect(verify).toHaveBeenLastCalledWith('space-new', expect.arrayContaining(['wss://code.example.com']), undefined);

    await spaces.addSpace({ action: 'join', code: 'space-other##wss://code.example.com', customSignalingUrl: 'ws://typed:1' });
    expect(stored('space-other').customSignalingUrl).toBe('ws://typed:1');
  });

  it('pins the first answering server of a code list, keeps the rest as backups, and verifies through all of them', async () => {
    await spaces.addSpace({ action: 'join', code: 'space-new##wss://a.example.com,wss://b.example.com,wss://c.example.com' });
    expect(stored('space-new').customSignalingUrl).toBe('wss://a.example.com');
    expect(stored('space-new').fallbackSignalingUrls).toEqual(['wss://b.example.com', 'wss://c.example.com']);
    expect(verify).toHaveBeenLastCalledWith('space-new', expect.arrayContaining(['wss://a.example.com', 'wss://b.example.com', 'wss://c.example.com']), undefined);
  });

  const LAN_CODE = 'space-lan##ws://203.0.113.7:28080,ws://192.168.2.5:28080';

  it('pins the LAN address when both answer, so a member never depends on the router looping the public one back', async () => {
    await spaces.addSpace({ action: 'join', code: LAN_CODE });
    expect(stored('space-lan').customSignalingUrl).toBe('ws://192.168.2.5:28080');
    expect(stored('space-lan').fallbackSignalingUrls).toEqual(['ws://203.0.113.7:28080']);
  });

  it('pins the public address when only it answers, keeping the LAN one as the backup', async () => {
    verify.mockImplementation(async () => ({ result: 'exists', found: ['ws://203.0.113.7:28080'] }));
    await spaces.addSpace({ action: 'join', code: LAN_CODE });
    expect(stored('space-lan').customSignalingUrl).toBe('ws://203.0.113.7:28080');
    expect(stored('space-lan').fallbackSignalingUrls).toEqual(['ws://192.168.2.5:28080']);
  });

  describe("a code naming several hosts", () => {
    const A = 'A'.repeat(43);
    const B = 'B'.repeat(43);
    const A_PUBLIC = `wss://203.0.113.7:28080/?fp=${A}`;
    const A_LAN = `wss://192.168.2.5:28080/?fp=${A}`;
    const B_PUBLIC = `wss://198.51.100.9:28080/?fp=${B}`;
    const B_LAN = `wss://192.168.2.9:28080/?fp=${B}`;
    const CODE = `space-hosts##${A_PUBLIC},${B_LAN},${A_LAN},${B_PUBLIC}`;
    const answered = (found: string[]) => verify.mockImplementation(async () => ({ result: 'exists', found }));

    it("pins the first host's LAN address over a later host's", async () => {
      await spaces.addSpace({ action: 'join', code: CODE });
      expect(stored('space-hosts').customSignalingUrl).toBe(A_LAN);
      expect(stored('space-hosts').fallbackSignalingUrls).toEqual([A_PUBLIC, B_LAN, B_PUBLIC]);
    });

    it("pins the first host's public address when its LAN one is silent, never a later host's LAN one", async () => {
      answered([A_PUBLIC, B_LAN, B_PUBLIC]);
      await spaces.addSpace({ action: 'join', code: CODE });
      expect(stored('space-hosts').customSignalingUrl).toBe(A_PUBLIC);
    });

    it("pins a first server that names no certificate over a later host's LAN address", async () => {
      await spaces.addSpace({ action: 'join', code: `space-hosts##wss://signal.example.com,${B_LAN}` });
      expect(stored('space-hosts').customSignalingUrl).toBe('wss://signal.example.com');
    });

    it('pins the first server that answered, in code order, when no address of the first host did', async () => {
      answered([B_PUBLIC, B_LAN]);
      await spaces.addSpace({ action: 'join', code: `space-hosts##${A_PUBLIC},${B_PUBLIC},${B_LAN}` });
      expect(stored('space-hosts').customSignalingUrl).toBe(B_PUBLIC);
    });
  });

  it("discards the code's whole list when the dialog names a server", async () => {
    await spaces.addSpace({ action: 'join', code: 'space-new##wss://a.example.com,wss://b.example.com', customSignalingUrl: 'ws://typed:1' });
    expect(stored('space-new').customSignalingUrl).toBe('ws://typed:1');
    expect(stored('space-new')).not.toHaveProperty('fallbackSignalingUrls');
  });

  describe('a fresh code for a Space already held', () => {
    const FP = 'F'.repeat(43);
    const OLD_PIN = `wss://203.0.113.7:28080/?fp=${'O'.repeat(43)}`;
    const PUBLIC = `wss://198.51.100.9:28090/?fp=${FP}`;
    const LAN = `wss://192.168.2.5:28090/?fp=${FP}`;
    const held = (over: Partial<SpaceInfo> = {}): void =>
      writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: ROOMS, spaceKey: KEY, customSignalingUrl: OLD_PIN, joinSecret: 'pw', ...over }, OTHER]);

    it("repins it to where a probe finds it now, a LAN address first, through the record's join secret", async () => {
      held();
      expect(await spaces.addSpace({ action: 'join', code: `space-1##${PUBLIC},${LAN}` })).toEqual({ ok: true });
      expect(verify).toHaveBeenCalledWith('space-1', [PUBLIC, LAN], 'pw');
      expect(stored()).toMatchObject({ customSignalingUrl: LAN, fallbackSignalingUrls: [PUBLIC] });
    });

    it('asks no server when the code names only what the record already holds', async () => {
      held({ fallbackSignalingUrls: [PUBLIC] });
      await spaces.addSpace({ action: 'join', code: `space-1##${OLD_PIN},${PUBLIC}` });
      expect(verify).not.toHaveBeenCalled();
      expect(stored().customSignalingUrl).toBe(OLD_PIN);
    });

    it('keeps the record and says why when no new server has the Space', async () => {
      held();
      verify.mockImplementation(async () => ({ result: 'unreachable', found: [] }));
      expect(await spaces.addSpace({ action: 'join', code: `space-1##${PUBLIC}` })).toEqual({ ok: false, reason: 'unreachable' });
      expect(stored().customSignalingUrl).toBe(OLD_PIN);
    });

    it('switches to nothing when the record went while the probe ran', async () => {
      held();
      verify.mockImplementation(async () => {
        spaces.deleteSpace('space-1');
        return { result: 'exists', found: [PUBLIC] };
      });
      await spaces.addSpace({ action: 'join', code: `space-1##${PUBLIC}` });
      expect(readSetting('activeSpaceId')).not.toBe('space-1');
    });

    it('pins a typed server alone, keeping the backups', async () => {
      held({ fallbackSignalingUrls: [PUBLIC] });
      await spaces.addSpace({ action: 'join', code: 'space-1', customSignalingUrl: 'wss://typed.example.com' });
      expect(verify).toHaveBeenCalledWith('space-1', ['wss://typed.example.com'], 'pw');
      expect(stored()).toMatchObject({ customSignalingUrl: 'wss://typed.example.com', fallbackSignalingUrls: [PUBLIC] });
    });

    it('leaves a Space this PC hosts alone, since its addresses are this PC\'s own', async () => {
      writeSetting('spaces', [{ id: 'space-1', name: 'Space One', rooms: ROOMS, hosted: true }, OTHER]);
      await spaces.addSpace({ action: 'join', code: `space-1##${PUBLIC}` });
      expect(verify).not.toHaveBeenCalled();
      expect(stored()).not.toHaveProperty('customSignalingUrl');
    });
  });

  it('refuses a code from a later format, asking no server', async () => {
    expect(await spaces.addSpace({ action: 'join', code: `v2:space-new#${KEY}` })).toEqual({ ok: false, reason: 'newer' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('refuses a code naming no server, asking no server; a code naming one still verifies', async () => {
    expect(await spaces.addSpace({ action: 'join', code: 'space-new' })).toEqual({ ok: false, reason: 'no-server' });
    expect(verify).not.toHaveBeenCalled();

    await spaces.addSpace({ action: 'join', code: 'space-named##wss://code.example.com' });
    expect(verify).toHaveBeenCalledWith('space-named', ['wss://code.example.com'], undefined);

    // A known Space joins through its own record, so a code naming no server still switches to it.
    expect(await spaces.addSpace({ action: 'join', code: 'space-1' })).toEqual({ ok: true });
    expect(readSetting('activeSpaceId')).toBe('space-1');
  });

  it('joins as a placeholder Space with no rooms, its name waiting in the welcome', async () => {
    await spaces.addSpace({ action: 'join', code: 'space-new', customSignalingUrl: 'ws://typed:1' });

    expect(stored('space-new')).toEqual({ id: 'space-new', name: 'Space', rooms: [], sealed: ['name'], customSignalingUrl: 'ws://typed:1', joinSecret: undefined });
  });
});
