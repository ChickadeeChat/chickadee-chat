// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostReach, LocalSignalingStatus } from '../../../ipc/channels';
import type { SeenPeer } from './peerBoxes';
import { newSpaceKey, publishedWhisperKey } from './chatCrypto';
import { newIdentity } from './testIdentity';
import { readPresence, resetPresence, writePresence } from './presence';
import { readToasts, resetToasts } from './toasts';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import.
let enterInviteCode: typeof import('./spaceKey').enterInviteCode;
let adoptSpaceKey: typeof import('./spaceKey').adoptSpaceKey;
let awaitingVouch: typeof import('./spaceKey').awaitingVouch;
let lacksSpaceKey: typeof import('./spaceKey').lacksSpaceKey;
let activeSpaceKey: typeof import('./spaceKey').activeSpaceKey;
let onActiveSpaceKey: typeof import('./spaceKey').onActiveSpaceKey;
let parseInviteCode: typeof import('./spaceKey').parseInviteCode;
let inviteCode: typeof import('./spaceKey').inviteCode;
let copyInviteCode: typeof import('./spaceKey').copyInviteCode;
let readSetting: typeof import('./settings').readSetting;
let writeSettings: typeof import('./settings').writeSettings;
const saveSettings = vi.fn();
const writeClipboard = vi.fn().mockResolvedValue(undefined);
let hostNow: LocalSignalingStatus = { running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null };
let pushHost: (status: LocalSignalingStatus) => void;

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings,
    writeClipboard,
    localSignaling: { status: async () => hostNow, onStatus: (listener: typeof pushHost) => { pushHost = listener; return () => {}; }, claimServedRecords: async () => [], onServedSnapshots: () => () => {} },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ enterInviteCode, adoptSpaceKey, awaitingVouch, lacksSpaceKey, parseInviteCode, inviteCode, copyInviteCode, activeSpaceKey, onActiveSpaceKey } = await import('./spaceKey'));
  ({ readSetting, writeSettings } = await import('./settings'));
});

const friend = await newIdentity();
const KEY = 'k'.repeat(43);
const stored = () => readSetting('spaces')[0]!;
const member = (userId: string, whisperKey: string, leftAt?: number) => ({
  peer: { id: `p-${userId}`, userId, whisperKey } as SeenPeer,
  roomId: null,
  ...(leftAt ? { leftAt } : {}),
});
const present = (...spacePresence: ReturnType<typeof member>[]) => writePresence({ ...readPresence(), status: 'connected', spacePresence });

beforeEach(() => {
  writeSettings({ activeSpaceId: 'space-1', spaces: [{ id: 'space-1', name: 'Lounge', rooms: [], ownerId: 'u-owner' }] });
  resetPresence();
  resetToasts();
  saveSettings.mockClear();
});

describe('parseInviteCode', () => {
  it('splits the id from its key at the first #', () => {
    expect(parseInviteCode(`  space-1#${KEY}  `)).toStrictEqual({ spaceId: 'space-1', spaceKey: KEY });
  });

  it('takes a bare id as a code with no key', () => {
    expect(parseInviteCode(' space-1 ')).toStrictEqual({ spaceId: 'space-1' });
  });

  it('keeps the id but drops a key that is not one', () => {
    expect(parseInviteCode('space-1#short')).toStrictEqual({ spaceId: 'space-1' });
    expect(parseInviteCode('space-1#')).toStrictEqual({ spaceId: 'space-1' });
  });

  it("reads the servers from the third field, only as explicit ws:// or wss:// addresses", () => {
    expect(parseInviteCode(`space-1#${KEY}#wss://Signal.Example.com/`)).toStrictEqual({ spaceId: 'space-1', spaceKey: KEY, serverUrls: ['wss://signal.example.com'] });
    expect(parseInviteCode('space-1##ws://192.168.1.5:8080')).toStrictEqual({ spaceId: 'space-1', serverUrls: ['ws://192.168.1.5:8080'] });
    for (const server of ['192.168.1.5:8080', 'https://example.com', 'wss://']) {
      expect(parseInviteCode(`space-1#${KEY}#${server}`), server).toStrictEqual({ spaceId: 'space-1', spaceKey: KEY });
    }
  });

  // Thirteen is frozen with v1.0: the pin plus four hosts of three addresses.
  it('reads a comma list in order, skipping an unreadable entry and reading at most thirteen', () => {
    expect(parseInviteCode('space-1##wss://a.example,wss://b.example').serverUrls).toEqual(['wss://a.example', 'wss://b.example']);
    expect(parseInviteCode('space-1##wss://a.example,b.example:1,wss://c.example').serverUrls).toEqual(['wss://a.example', 'wss://c.example']);
    const many = Array.from({ length: 14 }, (_, i) => `wss://h${i}.example`);
    expect(parseInviteCode(`space-1##${many.join(',')}`).serverUrls).toEqual(many.slice(0, 13));
  });

  it('skips fields after the servers, and refuses a code tagged with a later version whole', () => {
    expect(parseInviteCode(`space-1#${KEY}#wss://example.com#later`)).toStrictEqual({ spaceId: 'space-1', spaceKey: KEY, serverUrls: ['wss://example.com'] });
    expect(parseInviteCode(`v2:space-1#${KEY}`)).toStrictEqual({ spaceId: '', newer: true });
  });

  it('reads a port-less list as separate hosts', () => {
    expect(parseInviteCode('space-1##wss://a.example,wss://b.example').serverUrls).toHaveLength(2);
  });

  it('still reads the key of a code that carries a later field after it', () => {
    expect(parseInviteCode(`space-1#${KEY}#srv=wss://example.com`).spaceKey).toBe(KEY);
  });

  it('reads the code at the end of a whole invite message', () => {
    const message = (code: string) => `Join “Lounge” on Chickadee Chat (Windows): https://chickadeechat.github.io/\nInvite code: ${code}`;
    expect(parseInviteCode(message(`space-1#${KEY}#wss://a.example`))).toStrictEqual({ spaceId: 'space-1', spaceKey: KEY, serverUrls: ['wss://a.example'] });
    expect(parseInviteCode(message(`v2:space-1#${KEY}`))).toStrictEqual({ spaceId: '', newer: true });
  });

  it("reads the code an invite link's #join= fragment carries, the page's or the app's, and nothing from a broken one", () => {
    const link = `#join=${encodeURIComponent(`space-1#${KEY}#wss://a.example`)}`;
    const parsed = { spaceId: 'space-1', spaceKey: KEY, serverUrls: ['wss://a.example'] };
    expect(parseInviteCode(`https://chickadeechat.github.io/${link}`)).toStrictEqual(parsed);
    expect(parseInviteCode(`chickadee-chat://join/${link}`)).toStrictEqual(parsed);
    expect(parseInviteCode('chickadee-chat://join/#join=%E0%A4%A')).toStrictEqual({ spaceId: '' });
  });
});

describe('enterInviteCode', () => {
  it("refuses another Space's code with a toast and adopts nothing", async () => {
    expect(await enterInviteCode(`space-2#${newSpaceKey()}`)).toBe(false);
    expect(readToasts()).toHaveLength(1);
    expect(stored().spaceKey).toBeUndefined();
  });

  it('refuses a code with no key in it, with a toast', async () => {
    expect(await enterInviteCode('space-1')).toBe(false);
    expect(readToasts()).toHaveLength(1);
  });

  it('takes the key of a code for this Space as far as the vouching check', async () => {
    expect(await enterInviteCode(` space-1#${KEY} `)).toBe(false);
    expect(readToasts()).toHaveLength(1);
    expect(stored().spaceKey).toBeUndefined();
  });

  it('holds the unlock for a second after the code is taken, so the field can show its check', async () => {
    const key = newSpaceKey();
    present(member(friend.userId, await publishedWhisperKey(key, 'space-1', friend)));
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      expect(await enterInviteCode(`space-1#${key}`)).toBe(true);
      expect(stored().spaceKey).toBeUndefined();
      vi.advanceTimersByTime(1000);
      expect(stored().spaceKey).toBe(key);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing with no active Space', async () => {
    writeSettings({ activeSpaceId: null });
    expect(await enterInviteCode(`space-1#${newSpaceKey()}`)).toBe(false);
    expect(readToasts()).toEqual([]);
  });
});

describe('inviteCode', () => {
  const hosted = () => ({ ...stored(), spaceKey: KEY, hosted: true as const });

  it('gives a hosted Space the addresses main reports for this PC, capped', () => {
    const urls = Array.from({ length: 15 }, (_, i) => `ws://192.168.1.${i + 1}:28080`);
    pushHost({ running: true, port: 28_080, urls, error: null, reach: 'off', ipv6: null });
    expect(inviteCode(hosted(), 'u-owner')).toBe(`space-1#${KEY}#${urls.slice(0, 13).join(',')}`);
  });

  it('leads a hosted Space\'s code with the host its ledger ranks first, then this PC', () => {
    const own = 'F'.repeat(43);
    const box = [`wss://203.0.113.7:28080/?fp=${'A'.repeat(43)}`, `wss://192.168.1.7:28080/?fp=${'A'.repeat(43)}`];
    const mine = [`wss://198.51.100.9:28080/?fp=${own}`, `wss://192.168.1.9:28080/?fp=${own}`];
    writeSettings({ hostTls: { cert: 'C', key: 'K', fp: own } });
    pushHost({ running: true, port: 28_080, urls: mine, error: null, reach: 'off', ipv6: null });
    const ledger = { gen: 0, rev: 1, hosts: [{ userId: 'a'.repeat(43), fp: 'A'.repeat(43) }, { userId: 'o'.repeat(43), fp: own }], bans: [], switches: {}, sig: 's'.repeat(86) };
    const space = { ...hosted(), fallbackSignalingUrls: [...mine, ...box, 'wss://127.0.0.1:28080/'], ledger };
    expect(inviteCode(space, 'u-owner')).toBe(`space-1#${KEY}#${[...box, ...mine].join(',')}`);
  });

  it('gives a hosted Space no code, after a toast, while hosting is not running', () => {
    pushHost({ running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null });
    expect(inviteCode(hosted(), 'u-owner')).toBeNull();
    expect(readToasts()).toHaveLength(1);
  });

  it('mints the key of a keyless Space for its owner when it is live and nobody else publishes one', () => {
    present(member('u-owner', 'w-own'), member('u-other', ''));
    const [id, key] = inviteCode(stored(), 'u-owner')!.split('#');
    expect(id).toBe('space-1');
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('persists what it minted, so the next copy is the same code', () => {
    present();
    const first = inviteCode(stored(), 'u-owner');
    expect(stored().spaceKey).toBe(first!.split('#')[1]);
    expect(inviteCode(stored(), 'u-owner')).toBe(first);
  });

  it("is not blocked by the owner's own other session publishing a key", () => {
    present(member('u-owner', 'w-other-session'));
    expect(inviteCode(stored(), 'u-owner')).toMatch(/^space-1#/);
  });

  it('gives the owner no code, one toast and no write when another member publishes a key', () => {
    present(member('u-other', 'w-other'));
    expect(inviteCode(stored(), 'u-owner')).toBeNull();
    expect(readToasts()).toHaveLength(1);
    expect(stored()).not.toHaveProperty('spaceKey');
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('counts a member who just left, since they still hold a key', () => {
    present(member('u-other', 'w-other', Date.now()));
    expect(inviteCode(stored(), 'u-owner')).toBeNull();
    expect(stored()).not.toHaveProperty('spaceKey');
  });

  it('does not mint for a Space that is not the active one', () => {
    present();
    writeSettings({ activeSpaceId: 'space-2' });
    expect(inviteCode(stored(), 'u-owner')).toBeNull();
    expect(readToasts()).toHaveLength(1);
    expect(stored()).not.toHaveProperty('spaceKey');
  });

  it('does not mint while not connected', () => {
    present();
    writePresence({ ...readPresence(), status: 'connecting' });
    expect(inviteCode(stored(), 'u-owner')).toBeNull();
    expect(readToasts()).toHaveLength(1);
    expect(stored()).not.toHaveProperty('spaceKey');
  });

  it("carries the Space's pinned server after its key, but never a loopback one", () => {
    writeSettings({ spaces: [{ ...stored(), spaceKey: KEY, customSignalingUrl: 'ws://192.168.1.5:8080' }] });
    expect(inviteCode(stored(), 'u-member')).toBe(`space-1#${KEY}#ws://192.168.1.5:8080`);
    for (const loopback of ['ws://localhost:8080', 'ws://127.0.0.1:8080', 'ws://[::1]:8080']) {
      writeSettings({ spaces: [{ ...stored(), customSignalingUrl: loopback }] });
      expect(inviteCode(stored(), 'u-member'), loopback).toBe(`space-1#${KEY}`);
    }
  });

  it('carries the pin then its backups in order, dropping a loopback backup', () => {
    const space = { ...stored(), spaceKey: KEY, customSignalingUrl: 'wss://a.example', fallbackSignalingUrls: ['wss://b.example', 'ws://localhost:1', 'wss://c.example'] };
    expect(inviteCode(space, 'u-member')).toBe(`space-1#${KEY}#wss://a.example,wss://b.example,wss://c.example`);
    expect(parseInviteCode(inviteCode(space, 'u-member')!).serverUrls).toEqual(['wss://a.example', 'wss://b.example', 'wss://c.example']);
  });

  it('emits no server field for an absent or loopback pin, even with backups', () => {
    const backups = { ...stored(), spaceKey: KEY, fallbackSignalingUrls: ['wss://b.example'] };
    expect(inviteCode(backups, 'u-member')).toBe(`space-1#${KEY}`);
    expect(inviteCode({ ...backups, customSignalingUrl: 'ws://127.0.0.1:8080' }, 'u-member')).toBe(`space-1#${KEY}`);
  });

  it('gives a member without the key the bare id, silently, and writes nothing', () => {
    present();
    expect(inviteCode(stored(), 'u-member')).toBe('space-1');
    expect(inviteCode(stored(), '')).toBe('space-1');
    expect(readToasts()).toEqual([]);
    expect(stored()).not.toHaveProperty('spaceKey');
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('reuses a key the Space holds, for a member as for the owner', () => {
    writeSettings({ spaces: [{ ...stored(), spaceKey: KEY }] });
    expect(inviteCode(stored(), 'u-owner')).toBe(`space-1#${KEY}`);
    expect(inviteCode(stored(), 'u-member')).toBe(`space-1#${KEY}`);
  });
});

describe('adoptSpaceKey', () => {
  it('takes a key the record already holds with no check, cue, toast or write', async () => {
    writeSettings({ spaces: [{ ...stored(), spaceKey: KEY }] });
    saveSettings.mockClear();
    expect(await adoptSpaceKey('space-1', KEY, 'u-test')).toBe(true);
    expect(readToasts()).toEqual([]);
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('lets a newer waiting adoption supersede the older one', async () => {
    const first = adoptSpaceKey('space-1', KEY, 'u-test', true);
    void adoptSpaceKey('space-1', KEY, 'u-test', true);
    expect(await first).toBe(false);
  });
});

describe('a pasted key nobody online can vouch for', () => {
  it('waits, then adopts it once a member publishes a key it verifies', async () => {
    const key = newSpaceKey();
    expect(await adoptSpaceKey('space-1', key, 'u-test')).toBe(false);
    expect(awaitingVouch('space-1')).toBe(true);
    expect(stored().spaceKey).toBeUndefined();

    present(member(friend.userId, await publishedWhisperKey(key, 'space-1', friend)));
    await vi.waitFor(() => expect(stored().spaceKey).toBe(key));
    expect(awaitingVouch('space-1')).toBe(false);
  });

  it('drops it with a toast when the first member to publish holds another key', async () => {
    const key = newSpaceKey();
    await adoptSpaceKey('space-1', key, 'u-test');
    resetToasts();

    present(member(friend.userId, await publishedWhisperKey(newSpaceKey(), 'space-1', friend)));
    await vi.waitFor(() => expect(awaitingVouch('space-1')).toBe(false));
    expect(stored().spaceKey).toBeUndefined();
    expect(readToasts()).toHaveLength(1);
  });

  it('stops waiting once another Space is active', async () => {
    await adoptSpaceKey('space-1', newSpaceKey(), 'u-test');
    writeSettings({ activeSpaceId: 'space-2' });
    present();
    expect(awaitingVouch('space-1')).toBe(false);
  });
});

describe('a pasted key waiting for its join', () => {
  // The retries go on, and the one that lands is the join the key waits for.
  it('keeps waiting through slowed retries, then takes the key once the roster arrives', async () => {
    const key = newSpaceKey();
    const peer = member(friend.userId, await publishedWhisperKey(key, 'space-1', friend));
    const pending = adoptSpaceKey('space-1', key, 'u-test', true);
    writePresence({ ...readPresence(), status: 'error', error: 'Lost connection to the signaling server. Retrying…', spacePresence: [] });
    writePresence({ ...readPresence(), status: 'connecting', error: null, spacePresence: [] });
    present(peer);
    expect(await pending).toBe(true);
    await vi.waitFor(() => expect(stored().spaceKey).toBe(key));
  });

  it('stops at a refusal', async () => {
    const pending = adoptSpaceKey('space-1', newSpaceKey(), 'u-test', true);
    writePresence({ ...readPresence(), status: 'kicked', error: 'This Space is locked.' });
    expect(await pending).toBe(false);
  });
});

describe('lacksSpaceKey', () => {
  it('is true with no key while another member publishes one', () => {
    present(member('u-ada', 'pk.mac'));
    expect(lacksSpaceKey()).toBe(true);
  });

  it('is false when we hold the key', () => {
    writeSettings({ spaces: [{ ...stored(), spaceKey: KEY }] });
    present(member('u-ada', 'pk.mac'));
    expect(lacksSpaceKey()).toBe(false);
  });

  it('is false when nobody publishes a key, or only our own entry does', () => {
    present(member('u-ada', ''));
    expect(lacksSpaceKey()).toBe(false);
    present(member('u-test', 'pk.mac'));
    expect(lacksSpaceKey()).toBe(false);
  });
});

describe('activeSpaceKey', () => {
  const keyed = (id: string, spaceKey?: string) => ({ id, name: id, rooms: [], ownerId: 'u-owner', ...(spaceKey ? { spaceKey } : {}) });

  it('is null when the active Space has no key, or there is no active Space', () => {
    expect(activeSpaceKey()).toBeNull();
    writeSettings({ spaces: [{ ...stored(), spaceKey: KEY }], activeSpaceId: null });
    expect(activeSpaceKey()).toBeNull();
  });

  it('is the same object across a write that leaves the id and key alone', () => {
    writeSettings({ spaces: [{ ...stored(), spaceKey: KEY }] });
    const first = activeSpaceKey();
    expect(first).toMatchObject({ spaceId: 'space-1', spaceKey: KEY });
    writeSettings({ spaces: [{ ...stored(), name: 'Renamed' }] });
    expect(activeSpaceKey()).toBe(first);
  });

  it('is a new object with a new pair after the key changes or another keyed Space is activated', () => {
    const other = 'o'.repeat(43);
    writeSettings({ spaces: [{ ...stored(), spaceKey: KEY }, keyed('space-2', other)] });
    const first = activeSpaceKey()!;
    writeSettings({ spaces: [{ ...stored(), spaceKey: other }, keyed('space-2', other)] });
    const rekeyed = activeSpaceKey()!;
    expect(rekeyed).not.toBe(first);
    expect(rekeyed.pair).not.toBe(first.pair);
    writeSettings({ activeSpaceId: 'space-2' });
    const switched = activeSpaceKey()!;
    expect(switched).not.toBe(rekeyed);
    expect(switched.pair).not.toBe(rekeyed.pair);
  });

  it('tells a listener once per change, not on an unrelated write, and not after unsubscribing', () => {
    writeSettings({ spaces: [{ ...stored(), spaceKey: KEY }] });
    activeSpaceKey();
    const listener = vi.fn();
    const stop = onActiveSpaceKey(listener);
    writeSettings({ spaces: [{ ...stored(), name: 'Renamed' }] });
    expect(listener).not.toHaveBeenCalled();
    writeSettings({ spaces: [{ ...stored(), spaceKey: 'n'.repeat(43) }] });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    writeSettings({ spaces: [{ ...stored(), spaceKey: 'm'.repeat(43) }] });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('copyInviteCode', () => {
  const hosted = () => ({ ...stored(), spaceKey: KEY, hosted: true as const });
  const live = (reach: HostReach, ipv6: 'open' | null = null) => {
    hostNow = { running: true, port: 28_080, urls: ['ws://192.168.1.5:28080'], error: null, reach, ipv6 };
  };
  const LAN_ONLY = 'Copied · only people on your network can join · see Settings → Connection';

  it.each(['unmapped', 'lan', 'off'] as const)('says the code works only on the network when reach is %s', async (reach) => {
    live(reach);
    expect(await copyInviteCode(hosted(), 'u-owner')).toBe(true);
    expect(readToasts().map((t) => t.text)).toEqual([LAN_ONLY]);
  });

  it.each(['internet', 'checking'] as const)('says nothing when reach is %s', async (reach) => {
    live(reach);
    expect(await copyInviteCode(hosted(), 'u-owner')).toBe(true);
    expect(readToasts()).toHaveLength(0);
  });

  it('says nothing when IPv6 is open', async () => {
    live('unmapped', 'open');
    await copyInviteCode(hosted(), 'u-owner');
    expect(readToasts()).toHaveLength(0);
  });

  it('copies the bare code by default and a message naming the invite page with withPage', async () => {
    const space = { ...stored(), spaceKey: KEY };
    writeClipboard.mockClear();
    await copyInviteCode(space, 'u-owner');
    expect(writeClipboard).toHaveBeenLastCalledWith(`space-1#${KEY}`);
    await copyInviteCode(space, 'u-owner', true);
    const text = writeClipboard.mock.calls.at(-1)![0] as string;
    expect(text).toContain(`https://chickadeechat.github.io/#join=space-1%23${KEY}\n`);
    expect(text.endsWith(`\nInvite code: space-1#${KEY}`)).toBe(true);
  });

  it('says nothing for a Space that is not hosted', async () => {
    live('unmapped');
    await copyInviteCode({ ...stored(), spaceKey: KEY }, 'u-owner');
    expect(readToasts()).toHaveLength(0);
  });
});
