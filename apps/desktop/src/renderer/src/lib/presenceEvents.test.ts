import type { VoicePreference } from '@chickadee/shared';
import { describe, expect, it } from 'vitest';
import {
  diffMembers,
  formatNameList,
  summarizePresenceBurst,
  type PresenceEvent,
  type PresenceMember,
} from './presenceEvents';

function member(userId: string, displayName: string, voicePreference: VoicePreference = ''): PresenceMember {
  return { userId, displayName, voicePreference };
}

function join(userId: string, name: string, voice: VoicePreference = ''): PresenceEvent {
  return { kind: 'join', member: member(userId, name, voice) };
}

function leave(userId: string, name: string, voice: VoicePreference = ''): PresenceEvent {
  return { kind: 'leave', member: member(userId, name, voice) };
}

describe('diffMembers', () => {
  it('reports arrivals and departures', () => {
    const d = diffMembers(new Set(['a', 'b']), new Set(['b', 'c']));
    expect(d.joined).toEqual(['c']);
    expect(d.left).toEqual(['a']);
  });

  it('reports nothing when membership is unchanged', () => {
    const d = diffMembers(new Set(['a', 'b']), new Set(['b', 'a']));
    expect(d.joined).toEqual([]);
    expect(d.left).toEqual([]);
  });

  it('is unaffected by a reconnect, which reminds session ids but not userIds', () => {
    // The whole reason membership is keyed on userId: after a reconnect every
    // Peer.id is new, but the people in the room are identical.
    const before = new Set(['user-a', 'user-b']);
    const after = new Set(['user-a', 'user-b']);
    expect(diffMembers(before, after)).toEqual({ joined: [], left: [] });
  });

  it('handles an empty previous roster (first populate)', () => {
    expect(diffMembers(new Set(), new Set(['a', 'b'])).joined).toEqual(['a', 'b']);
  });

  it('handles an emptied roster', () => {
    expect(diffMembers(new Set(['a', 'b']), new Set()).left).toEqual(['a', 'b']);
  });

  it('reports an equal-size swap as both a join and a leave', () => {
    // The old count-based cue was silent here: one in, one out looked like no
    // change at all.
    const d = diffMembers(new Set(['a']), new Set(['b']));
    expect(d.joined).toEqual(['b']);
    expect(d.left).toEqual(['a']);
  });
});

describe('formatNameList', () => {
  it('returns an empty string for no names', () => {
    expect(formatNameList([])).toBe('');
  });

  it('returns a lone name unchanged', () => {
    expect(formatNameList(['Alice'])).toBe('Alice');
  });

  it('joins two names with "and"', () => {
    expect(formatNameList(['Alice', 'Bob'])).toBe('Alice and Bob');
  });

  it('collapses the tail past the first two into "and N others"', () => {
    expect(formatNameList(['Alice', 'Bob', 'Carol', 'Dan'])).toBe('Alice, Bob and 2 others');
  });

  it('uses the singular for exactly one collapsed name', () => {
    expect(formatNameList(['Alice', 'Bob', 'Carol'])).toBe('Alice, Bob and 1 other');
  });
});

describe('summarizePresenceBurst', () => {
  it('summarizes a single arrival', () => {
    const s = summarizePresenceBurst([join('a', 'Alice')]);
    expect(s.speech).toBe('Alice joined the room.');
    expect(s.notice).toBe('Alice joined');
  });

  it('summarizes a single departure', () => {
    const s = summarizePresenceBurst([leave('a', 'Alice')]);
    expect(s.speech).toBe('Alice left the room.');
  });

  it('coalesces a pile-in into one sentence', () => {
    const s = summarizePresenceBurst([
      join('a', 'Alice'),
      join('b', 'Bob'),
      join('c', 'Carol'),
      join('d', 'Dan'),
    ]);
    expect(s.speech).toBe('Alice, Bob and 2 others joined the room.');
    expect(s.notice).toBe('Alice, Bob and 2 others joined');
  });

  it('speaks both clauses for a mixed burst, arrivals first', () => {
    const s = summarizePresenceBurst([leave('b', 'Bob'), join('a', 'Alice')]);
    expect(s.speech).toBe('Alice joined the room. Bob left the room.');
  });

  it('never raises a notification for departures alone', () => {
    expect(summarizePresenceBurst([leave('a', 'Alice'), leave('b', 'Bob')]).notice).toBeNull();
  });

  it('mentions only the arrivals in the notification of a mixed burst', () => {
    expect(summarizePresenceBurst([join('a', 'Alice'), leave('b', 'Bob')]).notice).toBe('Alice joined');
  });

  it("reads the announcement in the first arrival's voice", () => {
    const s = summarizePresenceBurst([join('a', 'Alice', 'female'), join('b', 'Bob', 'male')]);
    expect(s.voicePreference).toBe('female');
  });

  it("falls back to the departing member's voice when nobody arrived", () => {
    expect(summarizePresenceBurst([leave('b', 'Bob', 'male')]).voicePreference).toBe('male');
  });

  it('says nothing for an empty burst', () => {
    const s = summarizePresenceBurst([]);
    expect(s.speech).toBe('');
    expect(s.notice).toBeNull();
    expect(s.voicePreference).toBe('');
  });
});
