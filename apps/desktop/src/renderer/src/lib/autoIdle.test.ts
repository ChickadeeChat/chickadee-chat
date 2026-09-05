import { describe, expect, it } from 'vitest';
import { decideIdleStatus } from './autoIdle';

describe('decideIdleStatus', () => {
  it('moves online to idle and claims it', () => {
    expect(decideIdleStatus({ current: 'online', idle: true, autoSet: false })).toEqual({
      status: 'idle',
      autoSet: true,
    });
  });

  it('restores online only from an idle it set itself', () => {
    expect(decideIdleStatus({ current: 'idle', idle: false, autoSet: true })).toEqual({
      status: 'online',
      autoSet: false,
    });
  });

  // The bug every chat app has shipped once: DND is an explicit intent.
  it('never touches Do Not Disturb, in either direction', () => {
    expect(decideIdleStatus({ current: 'dnd', idle: true, autoSet: false })).toBeNull();
    expect(decideIdleStatus({ current: 'dnd', idle: false, autoSet: true })).toBeNull();
  });

  it('leaves a hand-picked Idle alone when input resumes', () => {
    expect(decideIdleStatus({ current: 'idle', idle: false, autoSet: false })).toBeNull();
  });

  it('does not re-claim an Idle the user picked while already idle', () => {
    expect(decideIdleStatus({ current: 'idle', idle: true, autoSet: false })).toBeNull();
  });

  it('changes nothing when online and active', () => {
    expect(decideIdleStatus({ current: 'online', idle: false, autoSet: false })).toBeNull();
    expect(decideIdleStatus({ current: 'online', idle: false, autoSet: true })).toBeNull();
  });
});
