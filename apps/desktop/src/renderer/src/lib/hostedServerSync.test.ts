// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_SPACE_FALLBACKS } from '@chickadee/shared';
import type { LocalSignalingStatus } from '../../../ipc/channels';
import type { OutboxMessage } from './outbox';
import { resetPresence, writePresence } from './presence';

// Counts the reads that only a full check makes.
vi.mock('./localHost', async (importOriginal) => {
  const real = await importOriginal<typeof import('./localHost')>();
  return { ...real, readLocalHost: vi.fn(real.readLocalHost) };
});

let pushStatus!: (status: LocalSignalingStatus) => void;
let writeSetting: typeof import('./settings').writeSetting;
let readSetting: typeof import('./settings').readSetting;
let subscribeOutbox: typeof import('./outbox').subscribeOutbox;
let readLocalHost: typeof import('./localHost').readLocalHost;

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'me' },
    saveSettings: vi.fn(),
    localSignaling: { status: async () => hostStatus(['ws://x']), onStatus: (cb: typeof pushStatus) => { pushStatus = cb; }, servedSnapshots: async () => [], onServedSnapshots: () => {} },
  } as unknown as typeof window.chickadee;
  ({ writeSetting, readSetting } = await import('./settings'));
  ({ subscribeOutbox } = await import('./outbox'));
  ({ readLocalHost } = await import('./localHost'));
  await import('./hostedServerSync');
});

const hostStatus = (urls: string[], running = true): LocalSignalingStatus => ({ running, port: 28_080, urls, error: null, reach: 'off', ipv6: null });
const PUBLIC = 'ws://203.0.113.7:28080';
const LAN = 'ws://192.168.2.5:28080';

const sent: OutboxMessage[] = [];
let stop: () => void;
let n = 0;
let id = '';

const space = (extra: object = {}) => writeSetting('spaces', [{ id, name: 'Den', rooms: [], hosted: true, ownerId: 'me', ...extra }]);
const connect = (status: 'connected' | 'reconnecting' = 'connected') => writePresence((s) => ({ ...s, status }));

beforeEach(() => {
  id = `space-${++n}`;
  resetPresence();
  connect();
  pushStatus(hostStatus([]));
  space();
  writeSetting('activeSpaceId', id);
  sent.length = 0;
  stop = subscribeOutbox((m) => sent.push(m));
});
afterEach(() => stop());

describe('syncHostedServers', () => {
  it("sends the host's urls once when owner, live and hosted", () => {
    pushStatus(hostStatus([PUBLIC, LAN]));
    expect(sent).toEqual([{ type: 'set-space-fallbacks', urls: [PUBLIC, LAN] }]);
  });

  it('cuts the list to the Space cap', () => {
    const urls = Array.from({ length: MAX_SPACE_FALLBACKS + 1 }, (_, i) => `ws://h${i}:1`);
    pushStatus(hostStatus(urls));
    expect(sent).toEqual([{ type: 'set-space-fallbacks', urls: urls.slice(0, MAX_SPACE_FALLBACKS) }]);
  });

  it.each([
    ['not the owner', () => space({ ownerId: 'them' })],
    ['not hosted', () => space({ hosted: undefined })],
    ['not live', () => connect('reconnecting')],
    ['not the active Space', () => writeSetting('activeSpaceId', null)],
  ])('sends nothing when %s', (_name, arrange) => {
    arrange();
    sent.length = 0;
    pushStatus(hostStatus([PUBLIC, LAN]));
    expect(sent).toEqual([]);
  });

  it('sends nothing when the server is not running or has no address', () => {
    pushStatus(hostStatus([PUBLIC], false));
    pushStatus(hostStatus([]));
    expect(sent).toEqual([]);
  });

  it('sends nothing when the record already holds the list', () => {
    space({ fallbackSignalingUrls: [PUBLIC, LAN] });
    sent.length = 0;
    pushStatus(hostStatus([PUBLIC, LAN]));
    expect(sent).toEqual([]);
  });

  it('does not send the same list again while the echo is pending, but sends a changed one', () => {
    pushStatus(hostStatus([PUBLIC, LAN]));
    writeSetting('activeSpaceId', null);
    writeSetting('activeSpaceId', id);
    pushStatus(hostStatus([PUBLIC, LAN]));
    expect(sent).toHaveLength(1);
    pushStatus(hostStatus(['ws://203.0.113.9:28080', LAN]));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ type: 'set-space-fallbacks', urls: ['ws://203.0.113.9:28080', LAN] });
  });

  it('sends again after a reconnect, since the first send may have died with the socket', () => {
    pushStatus(hostStatus([PUBLIC, LAN]));
    connect('reconnecting');
    connect();
    expect(sent).toHaveLength(2);
  });

  it('sends nothing on the socket of the Space being left', async () => {
    const { onSettingChange } = await import('./settings');
    // As in the app: useSignaling closes the old Space's socket in an activeSpaceId effect registered after this module's.
    let oldSocketOpen = true;
    const stopClosing = onSettingChange('activeSpaceId', () => {
      oldSocketOpen = false;
    });
    const onOldSocket: OutboxMessage[] = [];
    const stopOutbox = subscribeOutbox((m) => {
      if (oldSocketOpen) onOldSocket.push(m);
    });
    writeSetting('spaces', [
      { id: 'elsewhere', name: 'Elsewhere', rooms: [], ownerId: 'me' },
      { id, name: 'Den', rooms: [], hosted: true, ownerId: 'me' },
    ]);
    writeSetting('activeSpaceId', 'elsewhere');
    pushStatus(hostStatus([PUBLIC, LAN]));
    oldSocketOpen = true;
    onOldSocket.length = 0;
    writeSetting('activeSpaceId', id);
    stopClosing();
    stopOutbox();
    expect(onOldSocket).toEqual([]);
  });

  it('leaves the list unsent when the ledger grants this PC, since main publishes its addresses', () => {
    const fp = 'F'.repeat(43);
    writeSetting('hostTls', { ...readSetting('hostTls'), fp });
    space({ ledger: { gen: 0, rev: 1, hosts: [{ userId: 'me', fp }], bans: [], switches: {}, sig: 'x' } });
    pushStatus(hostStatus([PUBLIC, LAN]));
    expect(sent).toEqual([]);
  });

  it('does not re-run the check on a presence write that keeps the status', () => {
    pushStatus(hostStatus([PUBLIC, LAN]));
    vi.mocked(readLocalHost).mockClear();
    writePresence((s) => ({ ...s, endpoint: 'ws://elsewhere:1' }));
    expect(readLocalHost).not.toHaveBeenCalled();
  });
});
