import { describe, expect, it } from 'vitest';
import type { WhisperCandidate } from '../hooks/useWhisperCandidates';
import { SPACE_CHAT_KEY, type ChatMessage } from './chatTypes';
import {
  addRecipient,
  cannotAdd,
  parseWhisperCommand,
  previewLog,
  replyRecipients,
  resolveWhisperName,
  threadKey,
  threadMembers,
  unreadPreviewedIn,
} from './whisper';

describe('threadKey', () => {
  it('is one key per set of people, without you, whatever the order', () => {
    expect(threadKey(['cy', 'bob', 'me', 'bob'], 'me')).toBe(threadKey(['bob', 'cy'], 'me'));
    expect(threadMembers(threadKey(['cy', 'bob', 'me'], 'me'))).toEqual(['bob', 'cy']);
  });

  it('cannot be forged by a userId holding a separator', () => {
    expect(threadKey(['a,b'], 'me')).not.toBe(threadKey(['a', 'b'], 'me'));
    expect(threadKey(['a\nb'], 'me')).not.toBe(threadKey(['a', 'b'], 'me'));
  });

  it('reads a malformed key as no members', () => {
    expect(threadMembers('not json')).toEqual([]);
    expect(threadMembers('{"a":1}')).toEqual([]);
  });
});

describe('previewLog', () => {
  it('previews in the room while in one, else in the Space log, and nowhere a channel has chat off', () => {
    expect(previewLog({ roomId: 'tavern', roomChatOff: false, spaceChatOff: true })).toBe('tavern');
    expect(previewLog({ roomId: 'tavern', roomChatOff: true, spaceChatOff: false })).toBeNull();
    expect(previewLog({ roomId: null, roomChatOff: false, spaceChatOff: false })).toBe(SPACE_CHAT_KEY);
    expect(previewLog({ roomId: null, roomChatOff: false, spaceChatOff: true })).toBeNull();
  });
});

describe('parseWhisperCommand', () => {
  it('reads /w and /r with what follows', () => {
    expect(parseWhisperCommand('/w Bram hi there')).toEqual({ kind: 'w', rest: 'Bram hi there' });
    expect(parseWhisperCommand('/W bra')).toEqual({ kind: 'w', rest: 'bra' });
    expect(parseWhisperCommand('/r')).toEqual({ kind: 'r', rest: '' });
    expect(parseWhisperCommand('/r got it')).toEqual({ kind: 'r', rest: 'got it' });
  });

  it('leaves ordinary text and lookalikes alone', () => {
    expect(parseWhisperCommand('hello /w bram')).toBeNull();
    expect(parseWhisperCommand('/wave')).toBeNull();
    expect(parseWhisperCommand('/ready')).toBeNull();
  });
});

describe('resolveWhisperName', () => {
  const people = [
    { userId: 'u-ada', name: 'Ada' },
    { userId: 'u-adal', name: 'Ada Love' },
    { userId: 'u-bram', name: 'Bram' },
    { userId: 'u-bri', name: 'Bri' },
  ];

  it('takes the longest whole name, names with spaces included', () => {
    expect(resolveWhisperName('Ada Love you rolled a 20', people)).toEqual({ userId: 'u-adal', rest: 'you rolled a 20' });
    expect(resolveWhisperName('ada psst', people)).toEqual({ userId: 'u-ada', rest: 'psst' });
    expect(resolveWhisperName('Bram', people)).toEqual({ userId: 'u-bram', rest: '' });
  });

  it('takes a word that starts exactly one name, and nothing ambiguous', () => {
    expect(resolveWhisperName('bra hi', people)).toEqual({ userId: 'u-bram', rest: 'hi' });
    expect(resolveWhisperName('br hi', people)).toBeNull();
    expect(resolveWhisperName('zed hi', people)).toBeNull();
    expect(resolveWhisperName('', people)).toBeNull();
  });

  it('does not match a name that is only the start of a longer word', () => {
    expect(resolveWhisperName('Bramble hi', people)).toBeNull();
  });
});

describe('unreadPreviewedIn', () => {
  const line = (id: string, shownIn?: string, self = false): ChatMessage => ({
    id, userId: 'u', senderName: 'Ada', text: id, at: 0, self, ...(shownIn ? { shownIn } : {}),
  });

  it('reads a thread whose unread lines all previewed in the log', () => {
    expect(unreadPreviewedIn([line('a', 'other'), line('b', 'room'), line('c', 'room')], 2, 'room')).toBe(true);
  });

  it('keeps a thread with an unread line previewed elsewhere or nowhere', () => {
    expect(unreadPreviewedIn([line('a', 'other'), line('b', 'room')], 2, 'room')).toBe(false);
    expect(unreadPreviewedIn([line('a'), line('b', 'room')], 2, 'room')).toBe(false);
  });

  it('skips our own lines when finding the unread ones', () => {
    expect(unreadPreviewedIn([line('a', 'other'), line('b', 'room'), line('mine', 'other', true)], 1, 'room')).toBe(true);
  });
});

const person = (userId: string, over: Partial<WhisperCandidate> = {}): WhisperCandidate => ({
  userId,
  name: userId,
  color: '#ff6700',
  inRoom: true,
  reachable: true,
  ...over,
});
const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

describe('addRecipient', () => {
  it('adds a new person, and returns the same list for a repeat or a full one', () => {
    expect(addRecipient(['a'], 'b')).toEqual(['a', 'b']);
    const to = ['a'];
    expect(addRecipient(to, 'a')).toBe(to);
    expect(addRecipient(seven, 'h')).toBe(seven);
  });
});

describe('replyRecipients', () => {
  it('keeps members still in the Space, reachable or not, up to the cap', () => {
    const candidates = [person('a'), person('b', { reachable: false, unreachableReason: 'Offline' })];
    expect(replyRecipients(['a', 'gone', 'b'], candidates)).toEqual(['a', 'b']);
    expect(replyRecipients([...seven, 'h'], [...seven, 'h'].map((id) => person(id)))).toEqual(seven);
  });
});

describe('cannotAdd', () => {
  it('says why someone cannot be added, and never refuses someone already picked', () => {
    const off = person('x', { reachable: false, unreachableReason: 'Offline' });
    expect(cannotAdd(person('a'), [])).toBeUndefined();
    expect(cannotAdd(off, [])).toBe('Offline');
    expect(cannotAdd(off, ['x'])).toBeUndefined();
    expect(cannotAdd(person('h'), seven)).toBe('Up to 7 people');
    expect(cannotAdd(person('a'), seven)).toBeUndefined();
  });
});
