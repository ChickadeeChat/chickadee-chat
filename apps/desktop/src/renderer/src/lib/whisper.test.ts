import { describe, expect, it } from 'vitest';
import type { Peer, SpacePresence } from '@chickadee/shared';
import { SPACE_CHAT_KEY } from '../hooks/useChatLog';
import {
  isWhisperable,
  parseWhisperCommand,
  previewLog,
  resolveWhisperName,
  threadKey,
  threadMembers,
  undeliveredTo,
} from './whisper';

const member = (userId: string, over: { left?: boolean; whispersOff?: boolean; whisperKey?: string } = {}): SpacePresence => ({
  peer: { id: `s-${userId}`, userId, whispersOff: over.whispersOff ?? false, whisperKey: over.whisperKey ?? 'key' } as Peer,
  roomId: null,
  ...(over.left ? { leftAt: 1 } : {}),
});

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

describe('isWhisperable / undeliveredTo', () => {
  const presence = [member('bob'), member('gus', { left: true }), member('dax', { whispersOff: true }), member('eli', { whisperKey: '' })];

  it('reaches only members online with Chat on and a whisper key', () => {
    expect(isWhisperable(presence, 'bob')).toBe(true);
    expect(isWhisperable(presence, 'gus')).toBe(false);
    expect(isWhisperable(presence, 'dax')).toBe(false);
    expect(isWhisperable(presence, 'eli')).toBe(false);
    expect(isWhisperable(presence, 'nobody')).toBe(false);
  });

  it('lists the members a whisper would miss', () => {
    expect(undeliveredTo(['bob', 'gus', 'dax', 'eli'], presence)).toEqual(['gus', 'dax', 'eli']);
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
