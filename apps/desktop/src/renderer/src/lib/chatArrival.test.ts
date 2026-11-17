import { describe, expect, it } from 'vitest';
import type { ChatImageMeta, ChatReplay, ServerMessage } from '@chickadee/shared';
import type { SeenPeer } from './peerBoxes';
import { STALE_LINE_MS, arrivalOf as arrivalOrDrop, isBuiltInEndpoint, isStaleLine, ownMessage, replayOf, rollArrival, type ArrivalLog, type Scene } from './chatArrival';
import { SPACE_CHAT_KEY } from './chatTypes';
import { whisperLogKey } from './whisper';

const arrivalOf = (...args: Parameters<typeof arrivalOrDrop>) => arrivalOrDrop(...args)!;

const image: ChatImageMeta = { hash: 'a'.repeat(64), mime: 'image/webp', width: 1, height: 1, sizeBytes: 1 };
const ADA = { id: 'p-ada', displayName: 'Ada', voicePreference: 'female' } as SeenPeer;
const wire = { mid: 'm1', userId: 'u-ada', from: 'p-ada' };

const scene = (over: Partial<Scene> = {}): Scene => ({
  now: 5000,
  selfName: 'Me',
  peers: [ADA],
  channel: 'room',
  chatVisible: true,
  focused: true,
  inRoom: true,
  spaceCueInCall: false,
  taskbarPingsOnly: false,
  ...over,
});

const bools = [false, true];

describe('arrivalOf: a line', () => {
  for (const kind of ['space', 'room'] as const) {
    for (const inRoom of bools) {
      for (const mention of bools) {
        for (const onScreen of bools) {
          for (const focused of bools) {
            const name = `${kind} inRoom=${inRoom} mention=${mention} onScreen=${onScreen} focused=${focused}`;
            it(name, () => {
              const text = mention ? 'hey @Me' : 'hey';
              const a = arrivalOf(
                { kind },
                wire,
                { text },
                scene({ inRoom, focused, channel: onScreen ? kind : kind === 'space' ? 'room' : 'space' }),
              );
              expect(a.cue).toBe(kind === 'space' && inRoom && !mention ? null : mention ? 'chat-mention' : 'chat');
              expect(a.countUnread).toBe(mention || !onScreen);
              expect(a.taskbar).toBe(!focused);
              expect(a.notify).toEqual(mention && !focused ? { kind: 'mention', title: 'Ada mentioned you', body: text } : null);
              expect(a.speak).toBe(!(kind === 'space' && inRoom));
              expect(a.mentioned).toBe(mention);
            });
          }
        }
      }
    }
  }

  it('never reads aloud a line its sender already spoke into the call, but still cues it', () => {
    const a = arrivalOf({ kind: 'room' }, wire, { text: 'hey', voiced: true }, scene({ focused: false }));
    expect(a.speak).toBe(false);
    expect(a.cue).toBe('chat');
  });

  it('cues every Space line in a call when asked, still never reading one aloud', () => {
    const a = arrivalOf({ kind: 'space' }, wire, { text: 'hey' }, scene({ inRoom: true, spaceCueInCall: true }));
    expect(a.cue).toBe('chat');
    expect(a.speak).toBe(false);
  });

  it('bumps the taskbar only for a mention when it counts pings only', () => {
    const pings = scene({ focused: false, taskbarPingsOnly: true });
    expect(arrivalOf({ kind: 'room' }, wire, { text: 'hey' }, pings).taskbar).toBe(false);
    expect(arrivalOf({ kind: 'room' }, wire, { text: 'hey @Me' }, pings).taskbar).toBe(true);
  });

  it('counts as unread while the panel is closed', () => {
    expect(arrivalOf({ kind: 'room' }, wire, { text: 'hi' }, scene({ chatVisible: false })).countUnread).toBe(true);
  });

  it('names an unknown sender "Someone" with no voice', () => {
    const { message } = arrivalOf({ kind: 'room' }, wire, { text: 'hi' }, scene({ peers: [] }));
    expect(message).toMatchObject({ senderName: 'Someone', voicePreference: '' });
  });

  it('carries the sender, voice and arrival time, and only the optionals present', () => {
    expect(arrivalOf({ kind: 'room' }, wire, { text: 'hi' }, scene()).message).toEqual({
      id: 'm1',
      userId: 'u-ada',
      senderName: 'Ada',
      text: 'hi',
      at: 5000,
      self: false,
      voicePreference: 'female',
    });
    expect(arrivalOf({ kind: 'room' }, wire, { text: 'hi', replyTo: 'm0', image }, scene()).message).toMatchObject({ replyTo: 'm0', image });
  });
});

describe('a line sealed long before it arrives', () => {
  const NOW = 10 * STALE_LINE_MS;

  it('is dropped live, a line or a whisper, while a clock hours off or a line with no time still lands', () => {
    const whisper: ArrivalLog = { kind: 'whisper', thread: 't', previewKey: null, openThread: null, muted: false };
    for (const log of [{ kind: 'room' } as const, whisper]) {
      expect(arrivalOrDrop(log, wire, { text: 'old', at: NOW - STALE_LINE_MS - 1 }, scene({ now: NOW }))).toBeNull();
      expect(arrivalOrDrop(log, wire, { text: 'skewed', at: NOW - 5 * 60 * 60 * 1000 }, scene({ now: NOW }))).not.toBeNull();
      expect(arrivalOrDrop(log, wire, { text: 'no time' }, scene({ now: NOW }))).not.toBeNull();
    }
  });

  it('is judged in a catch-up against when the server says the line arrived', () => {
    const ago = 3 * STALE_LINE_MS;
    expect(isStaleLine({ text: 'kept', at: NOW - ago }, NOW - ago)).toBe(false);
    expect(isStaleLine({ text: 'replayed', at: NOW - 30 * STALE_LINE_MS }, NOW - ago)).toBe(true);
  });
});

describe('arrivalOf: a whisper', () => {
  const whisper = (over: Partial<Extract<ArrivalLog, { kind: 'whisper' }>> = {}): ArrivalLog => ({
    kind: 'whisper',
    thread: 't1',
    previewKey: 'room-1',
    openThread: null,
    muted: false,
    ...over,
  });

  const cases: [string, ArrivalLog, Partial<Scene>, boolean][] = [
    ['open thread on the tab', whisper({ openThread: 't1' }), { channel: 'whispers' }, true],
    ['another thread on the tab', whisper({ openThread: 't2' }), { channel: 'whispers' }, false],
    ['no thread open on the tab', whisper(), { channel: 'whispers' }, false],
    ['preview on screen in a room', whisper(), { channel: 'room' }, true],
    ['preview off screen', whisper(), { channel: 'space' }, false],
    ['Space preview on screen', whisper({ previewKey: SPACE_CHAT_KEY }), { channel: 'space' }, true],
    ['no preview log', whisper({ previewKey: null }), { channel: 'room' }, false],
    ['panel closed', whisper({ openThread: 't1' }), { channel: 'whispers', chatVisible: false }, false],
  ];
  for (const [name, log, over, shown] of cases) {
    for (const muted of bools) {
      for (const focused of bools) {
        it(`${name}, muted=${muted}, focused=${focused}`, () => {
          const text = 'psst';
          const a = arrivalOf({ ...log, muted } as ArrivalLog, wire, { text }, scene({ ...over, focused }));
          expect(a.countUnread).toBe(!shown);
          expect(a.cue).toBe(muted ? null : shown ? 'chat' : 'chat-mention');
          expect(a.taskbar).toBe(!muted && !focused);
          expect(a.notify).toEqual(!muted && !focused ? { kind: 'whisper', title: 'Ada whispered you', body: text, id: whisperLogKey('t1') } : null);
          expect(a.speak).toBe(false);
        });
      }
    }
  }

  it('previews in its log and belongs to its thread, with no mention', () => {
    const { message } = arrivalOf(whisper(), wire, { text: 'hi @Me' }, scene());
    expect(message).toMatchObject({ thread: 't1', shownIn: 'room-1' });
    expect(arrivalOf(whisper({ previewKey: null }), wire, { text: 'hi' }, scene()).message).not.toHaveProperty('shownIn');
  });

  it('shows a photo-only whisper as "Photo" and names an absent sender "Someone"', () => {
    const a = arrivalOf(whisper(), wire, { text: '', image }, scene({ focused: false, peers: [] }));
    expect(a.notify).toEqual({ kind: 'whisper', title: 'Someone whispered you', body: 'Photo', id: whisperLogKey('t1') });
    expect(a.message.image).toEqual(image);
  });
});

describe('arrivalOf: a deletion body on a line that is not an edit', () => {
  it('drops it live, as its replay lands only a hidden tombstone', () => {
    const body = { text: '', rev: 1, deleted: true } as const;
    const replayed = replayOf({ userId: 'u-ada', mid: 'm1', nameBox: '', box: 'b', ago: 0 }, body, 'Ada', 'u-me', 5000);
    expect(replayed.deleted).toBe(true);
    expect(arrivalOrDrop({ kind: 'room' }, wire, body, scene({ chatVisible: false }))).toBeNull();
    expect(arrivalOrDrop({ kind: 'whisper', thread: 't1', previewKey: null, openThread: null, muted: false }, wire, body, scene())).toBeNull();
  });
});

describe('replayOf', () => {
  const replay: ChatReplay = { userId: 'u-ada', mid: 'm1', nameBox: 'sealed', box: 'sealed', ago: 4000 };

  it('stamps the arrival time from its age, names the sender by its opened name box, and omits absent optionals', () => {
    expect(replayOf(replay, { text: 'hi' }, 'Ada', 'u-me', 10_000)).toEqual({
      id: 'm1',
      userId: 'u-ada',
      senderName: 'Ada',
      text: 'hi',
      at: 6000,
      self: false,
    });
  });

  it('carries a reply target and an image, and flags our own', () => {
    const m = replayOf({ ...replay, userId: 'u-me' }, { text: 'hi', replyTo: 'm0', image }, 'Me', 'u-me', 10_000);
    expect(m).toMatchObject({ self: true, replyTo: 'm0', image });
  });
});

describe('rollArrival', () => {
  const roll = { spec: { count: 1, sides: 6, modifier: 0 }, values: [4] };
  const msg = { type: 'roll', from: 'p-ada', userId: 'u-ada', mid: 'm1', box: 'b', nonce: 'n' } as Extract<ServerMessage, { type: 'roll' }>;
  const opened = { roll };
  const whisper: ArrivalLog = { kind: 'whisper', thread: 't1', previewKey: null, openThread: null, muted: false };
  const text = '🎲 rolled 1d6: 4';

  it('lands our own roll silent, as ours, under our current name', () => {
    const a = rollArrival({ kind: 'room' }, { ...msg, userId: 'u-me', from: 'p-me' }, opened, scene({ focused: false, chatVisible: false }), 'u-me', false);
    expect(a).toMatchObject({ cue: null, countUnread: false, taskbar: false, notify: null, speak: true });
    expect(a.message).toMatchObject({ self: true, senderName: 'Me', text, roll });
    expect(rollArrival(whisper, { ...msg, userId: 'u-me' }, opened, scene(), 'u-me', false).speak).toBe(false);
  });

  it('treats a room roll from another as a line and a whisper roll as a whisper', () => {
    const s = scene({ channel: 'space' });
    const line = rollArrival({ kind: 'room' }, msg, opened, s, 'u-me', false);
    const base = arrivalOf({ kind: 'room' }, wire, { text }, s);
    expect(line).toEqual({ ...base, message: { ...base.message, roll } });
    const w = rollArrival(whisper, msg, opened, scene({ focused: false }), 'u-me', false);
    expect(w).toMatchObject({ cue: 'chat-mention', countUnread: true, speak: false, notify: { kind: 'whisper', title: 'Ada whispered you' } });
    expect(w.message.thread).toBe('t1');
  });

  it('attaches verified only when true, and carries the reply', () => {
    expect(rollArrival({ kind: 'room' }, msg, opened, scene(), 'u-me', true).message.roll).toEqual({ ...roll, verified: true });
    expect(rollArrival({ kind: 'room' }, msg, opened, scene(), 'u-me', false).message.roll).not.toHaveProperty('verified');
    expect(rollArrival({ kind: 'room' }, msg, { ...opened, replyTo: 'm0' }, scene(), 'u-me', false).message.replyTo).toBe('m0');
  });

  it('replayOf attaches a replayed roll, verified or not', () => {
    const entry: ChatReplay = { userId: 'u-ada', mid: 'm1', nameBox: '', ago: 1000, box: 'b', nonce: 'n' };
    expect(replayOf(entry, { text, roll }, 'Ada', 'u-me', 5000, true).roll).toEqual({ ...roll, verified: true });
    expect(replayOf(entry, { text, roll }, 'Ada', 'u-me', 5000).roll).toEqual(roll);
    expect(replayOf(entry, { text }, 'Ada', 'u-me', 5000)).not.toHaveProperty('roll');
  });
});

describe('isBuiltInEndpoint', () => {
  it('matches a built-in server and never the empty endpoint', () => {
    expect(isBuiltInEndpoint('wss://a.example', ['wss://b.example', 'wss://a.example'])).toBe(true);
    expect(isBuiltInEndpoint('wss://evil.example', ['wss://a.example'])).toBe(false);
    expect(isBuiltInEndpoint('', [''])).toBe(false);
  });
});

describe('ownMessage', () => {
  it('echoes our line with only the optionals present', () => {
    expect(ownMessage('id1', 'u-me', 'Me', { text: 'hi' }, 7)).toEqual({ id: 'id1', userId: 'u-me', senderName: 'Me', text: 'hi', at: 7, self: true });
    expect(ownMessage('id1', 'u-me', 'Me', { text: 'hi', replyTo: 'm0', image }, 7)).toMatchObject({ replyTo: 'm0', image });
  });

  it("adds a whisper's extras", () => {
    expect(ownMessage('id1', 'u-me', 'Me', { text: 'hi' }, 7, { thread: 't1', shownIn: 'room-1', undelivered: ['u-x'] })).toMatchObject({
      self: true,
      thread: 't1',
      shownIn: 'room-1',
      undelivered: ['u-x'],
    });
  });
});
