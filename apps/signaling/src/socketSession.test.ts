import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { MAX_ID_LEN, SERVER_CLOSE_CODES, joinProofMessage, parseClientMessage, type ServerMessage } from '@chickadee/shared';
import { JOIN_DEADLINE_MS, type SignalingConfig } from './config';
import { openSocketSession } from './socketSession';
import { resetState, rooms as liveRooms, spaceConnections } from './state';
import { FakeSocket, TEST_ROOMS, nameBoxOf, testIdentity } from './handlers/sessionFakes';

// A pinned floor, so a raise of the real one leaves these joins admitted and a join without a version outdated.
vi.mock('@chickadee/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@chickadee/shared')>()),
  MIN_PROTOCOL_VERSION: 1,
}));

const dispatch = vi.hoisted(() => ({ throwNext: false }));

vi.mock('./handlers/dispatch', async (importOriginal) => {
  const real = await importOriginal<typeof import('./handlers/dispatch')>();
  return {
    ...real,
    dispatchClientMessage: (...args: Parameters<typeof real.dispatchClientMessage>) => {
      if (dispatch.throwNext) {
        dispatch.throwNext = false;
        throw new Error('handler threw');
      }
      real.dispatchClientMessage(...args);
    },
  };
});

const THIS_PC = '127.0.0.1';
const ANOTHER_MACHINE = '203.0.113.5';
const HOST = '127.0.0.1:8080';

const identities = new Map<string, ReturnType<typeof testIdentity>>();

/** One identity per label, so a label is the same user across joins; its userId is the public key. */
function identityOf(label: string): ReturnType<typeof testIdentity> {
  let identity = identities.get(label);
  if (!identity) {
    identity = testIdentity();
    identities.set(label, identity);
  }
  return identity;
}

interface Opened {
  socket: FakeSocket;
  session: ReturnType<typeof openSocketSession>;
  nonce: string;
  host: string;
}

function open(over: { address?: string; host?: string; joinSecret?: string; hosted?: SignalingConfig['hosted'] } = {}): Opened {
  const socket = new FakeSocket();
  const host = over.host ?? HOST;
  const session = openSocketSession(socket as unknown as WebSocket, { address: over.address ?? THIS_PC, host }, { joinSecret: over.joinSecret ?? '', hosted: over.hosted });
  return { socket, session, nonce: socket.first('challenge')!.nonce, host };
}

/** One message as the server's listener hands it over: raw JSON through parse. */
function say({ session }: Opened, raw: object): void {
  const msg = parseClientMessage(JSON.stringify(raw));
  if (msg) session.receive(msg);
}

/** A signed join by `label`; `fields` override or extend it, `proofOver` changes what is signed. */
function joinFor(s: Opened, label: string, fields: Record<string, unknown> = {}, proofOver: { nonce?: string; host?: string } = {}): Record<string, unknown> {
  const spaceId = typeof fields.spaceId === 'string' ? fields.spaceId : 'space-1';
  const who = identityOf(label);
  const proof = who.sign(joinProofMessage(proofOver.nonce ?? s.nonce, proofOver.host ?? s.host, spaceId));
  return { type: 'join', spaceId, room: null, nameBox: nameBoxOf(label), userId: who.userId, rooms: [], protocol: 1, proof, ...fields };
}

/** Everything the server sent, the challenge aside. */
const inboxOf = ({ socket }: Opened): ServerMessage[] => socket.sent.filter((m) => m.type !== 'challenge');

const welcomed = (s: Opened): boolean => s.socket.has('welcome');

/** Lets promises already resolved run, with setImmediate left real. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  dispatch.throwNext = false;
  resetState();
  vi.restoreAllMocks();
});

describe('a socket session', () => {
  it('drops a message whose handler throws and keeps answering', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ada = open();
    say(ada, joinFor(ada, 'user-ada'));
    expect(welcomed(ada)).toBe(true);

    dispatch.throwNext = true;
    say(ada, { type: 'release-spotlight' });
    say(ada, { type: 'ping' });

    expect(errors).toHaveBeenCalledWith(expect.stringContaining('release-spotlight'), expect.any(Error));
    expect(ada.socket.has('pong')).toBe(true);
  });

  it('answers a check-space for a junk or over-long Space id with the id clamped, once per socket', () => {
    const answers: ServerMessage[][] = [];
    for (const spaceId of [{ id: 'space-1' }, 'x'.repeat(500)]) {
      const s = open();
      say(s, { type: 'check-space', spaceId });
      say(s, { type: 'check-space', spaceId: 'space-1' });
      expect(s.socket.closedWith).toBe(1000);
      answers.push(inboxOf(s));
    }

    expect(answers).toEqual([
      [{ type: 'space-status', spaceId: '', exists: false, reason: 'not-found' }],
      [{ type: 'space-status', spaceId: 'x'.repeat(MAX_ID_LEN), exists: false, reason: 'not-found' }],
    ]);
  });

  it('tells a check-space with the wrong join secret so, without saying whether the Space exists', () => {
    const s = open({ joinSecret: 'pw' });
    say(s, { type: 'check-space', spaceId: 'space-1', secret: 'nope' });

    expect(inboxOf(s)).toEqual([{ type: 'space-status', spaceId: 'space-1', exists: false, reason: 'wrong-secret' }]);
  });

  it('ignores what a socket sends after the server closed it', () => {
    const s = open();
    s.socket.close(1008);
    say(s, { type: 'ping' });

    expect(inboxOf(s)).toEqual([]);
  });
});

describe('the join deadline', () => {
  it('terminates a socket that has not joined within the join deadline', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const s = open();
    say(s, { type: 'ping' });
    vi.advanceTimersByTime(JOIN_DEADLINE_MS);

    expect(s.socket.closedWith).toBe(1006);
  });

  it('leaves a joined socket open past the join deadline', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const s = open();
    say(s, joinFor(s, 'user-ada'));
    vi.advanceTimersByTime(JOIN_DEADLINE_MS);
    say(s, { type: 'ping' });

    expect(s.socket.readyState).toBe(1);
    expect(s.socket.has('pong')).toBe(true);
  });
});

describe('a refused join', () => {
  it('closes a build below the protocol floor as outdated, before any welcome', () => {
    for (const protocol of [undefined, 0]) {
      const s = open();
      say(s, joinFor(s, 'user-ada', { protocol }));
      expect(s.socket.closedWith, String(protocol)).toBe(SERVER_CLOSE_CODES.outdated);
      expect(inboxOf(s)).toEqual([]);
    }
    const ok = open();
    say(ok, joinFor(ok, 'user-ada', { protocol: 1 }));
    expect(ok.socket.closedWith).toBeNull();
  });

  it('closes a wrong or missing join secret as final, with a reason the client shows', () => {
    for (const secret of [undefined, 'wrong']) {
      const s = open({ joinSecret: 'hunter2' });
      const close = vi.spyOn(s.socket, 'close');
      say(s, joinFor(s, 'user-ada', { secret }));
      expect(close, String(secret)).toHaveBeenCalledWith(SERVER_CLOSE_CODES.joinSecret, 'Wrong or missing join secret.');
    }
    const ok = open({ joinSecret: 'hunter2' });
    say(ok, joinFor(ok, 'user-ada', { secret: 'hunter2' }));
    expect(ok.socket.closedWith).toBeNull();
  });
});

describe('a replayed join', () => {
  it('refuses a join replayed with the proof another server was sent', () => {
    const first = open();
    const join = joinFor(first, 'user-ada', { room: 'general', rooms: TEST_ROOMS });
    say(first, join);
    expect(welcomed(first)).toBe(true);

    const replay = open();
    say(replay, join);
    const otherHost = open();
    say(otherHost, joinFor(otherHost, 'user-ada', { room: 'general', rooms: TEST_ROOMS }, { host: 'other.example' }));

    for (const s of [replay, otherHost]) expect(s.socket.first('join-denied')).toMatchObject({ reason: 'identity-conflict' });
    say(first, { type: 'ping' });
    expect(first.socket.readyState).toBe(1);
    expect(first.socket.has('pong')).toBe(true);
    expect([...(liveRooms.get('space-1:general')?.values() ?? [])].some((c) => c.peer.userId === identityOf('user-ada').userId)).toBe(true);
  });

  it('E1: closes a socket whose join proof fails, so its next join costs no second signature check', () => {
    const forger = open();
    const forged = { ...joinFor(forger, 'user-ada'), proof: 'A'.repeat(86) };
    say(forger, forged);
    say(forger, forged);

    expect(forger.socket.readyState).toBe(3);
    expect(forger.socket.of('join-denied')).toHaveLength(1);
  });

  it('E2: counts a refused join instead of logging it, so a flood cannot replace the log', () => {
    const log = vi.mocked(console.log);
    log.mockClear();

    for (const fields of [{ proof: 'A'.repeat(86) }, { protocol: 0 }]) {
      const s = open();
      say(s, { ...joinFor(s, 'user-ada'), ...fields });
      expect(s.socket.closed).toBe(true);
    }

    expect(console.warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('proves identity when the client dialed another host and port than the server bound', () => {
    const s = open({ host: '203.0.113.7:40000' });
    say(s, joinFor(s, 'user-ada'));

    expect(welcomed(s)).toBe(true);
  });
});

describe('a session on a server told which Spaces it hosts', () => {
  it('answers another machine as if a Space it does not serve were unknown, and closes a join to it', () => {
    const hosted = { serves: (id: string) => id === 'mine' };
    const probe = open({ address: ANOTHER_MACHINE, hosted });
    say(probe, { type: 'check-space', spaceId: 'theirs' });
    expect(probe.socket.first('space-status')).toMatchObject({ exists: false, reason: 'not-found' });

    const joiner = open({ address: ANOTHER_MACHINE, hosted });
    say(joiner, joinFor(joiner, 'user-ada', { spaceId: 'theirs' }));
    expect(joiner.socket.closedWith).toBe(1008);
    expect(welcomed(joiner)).toBe(false);
  });

  it('handles what a client sends right after a join that waits on the gate', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // A real probe answers over the network, so the join waits on it.
    const standby = (): Promise<boolean> => new Promise((resolve) => setTimeout(() => resolve(false), 50));
    const s = open({ address: ANOTHER_MACHINE, hosted: { serves: () => true, standby } });
    say(s, joinFor(s, 'user-ada', { spaceId: 'mine' }));
    // What the Local Peer replays after every join: each mirror the join does not carry.
    say(s, { type: 'mic-state', muted: true });
    expect(welcomed(s)).toBe(false);
    await vi.advanceTimersByTimeAsync(50);

    expect(welcomed(s)).toBe(true);
    const conn = [...(spaceConnections.get('mine')?.values() ?? [])][0];
    expect(conn?.peer.muted).toBe(true);
  });

  it("closes another machine's join while a higher host holds the Space", async () => {
    const standby = vi.fn(async () => true);
    const s = open({ address: ANOTHER_MACHINE, hosted: { serves: () => true, standby } });
    say(s, joinFor(s, 'user-ada', { spaceId: 'mine' }));
    await settle();

    expect(standby).toHaveBeenCalledWith('mine');
    expect(s.socket.closedWith).toBe(1008);
    expect(welcomed(s)).toBe(false);
  });

  it('reports a successful join to `joined`, and a refused one not at all', () => {
    const joined = vi.fn();
    const hosted = { serves: (id: string) => id === 'mine', joined };

    const refused = open({ address: ANOTHER_MACHINE, hosted });
    say(refused, joinFor(refused, 'user-ada', { spaceId: 'theirs' }));
    expect(joined).not.toHaveBeenCalled();

    const ok = open({ address: ANOTHER_MACHINE, hosted });
    say(ok, joinFor(ok, 'user-bob', { spaceId: 'mine' }));
    expect(joined).toHaveBeenCalledTimes(1);
    expect(joined).toHaveBeenCalledWith(ANOTHER_MACHINE);
  });
});

describe('a session ending', () => {
  it('a socket that errors, then closes, leaves its room once', () => {
    const join = (label: string): Opened => {
      const s = open();
      say(s, joinFor(s, label, { room: 'general', rooms: TEST_ROOMS }));
      return s;
    };
    const ada = join('user-ada');
    const bob = join('user-bob');
    bob.socket.sent.length = 0;

    ada.session.ended(false);
    ada.session.ended(false);

    expect(bob.socket.of('peer-left')).toHaveLength(1);
  });

  it('a socket that died unclosed tells its room it dropped', () => {
    const ada = open();
    say(ada, joinFor(ada, 'user-ada', { room: 'general', rooms: TEST_ROOMS }));
    const bob = open();
    say(bob, joinFor(bob, 'user-bob', { room: 'general', rooms: TEST_ROOMS }));
    bob.socket.sent.length = 0;

    ada.session.ended(true);

    expect(bob.socket.of('peer-left')).toEqual([{ type: 'peer-left', peerId: expect.any(String), dropped: true }]);
  });
});
