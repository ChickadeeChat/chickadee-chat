import { describe, expect, it } from 'vitest';
import { decideAwayStatus } from './autoAway';

describe('decideAwayStatus', () => {
  it('moves online to idle and claims it', () => {
    expect(decideAwayStatus({ current: 'online', idle: true, autoSet: false })).toEqual({
      status: 'away',
      autoSet: true,
    });
  });

  it('restores online only from an idle it set itself', () => {
    expect(decideAwayStatus({ current: 'away', idle: false, autoSet: true })).toEqual({
      status: 'online',
      autoSet: false,
    });
  });

  // The bug every chat app has shipped once: DND is an explicit intent.
  it('never touches Do Not Disturb, in either direction', () => {
    expect(decideAwayStatus({ current: 'dnd', idle: true, autoSet: false })).toBeNull();
    expect(decideAwayStatus({ current: 'dnd', idle: false, autoSet: true })).toBeNull();
  });

  it('never touches Invisible', () => {
    expect(decideAwayStatus({ current: 'invisible', idle: true, autoSet: false })).toBeNull();
  });

  it('leaves a hand-picked Away alone when input resumes', () => {
    expect(decideAwayStatus({ current: 'away', idle: false, autoSet: false })).toBeNull();
  });

  it('does not re-claim an Away the user picked while already idle', () => {
    expect(decideAwayStatus({ current: 'away', idle: true, autoSet: false })).toBeNull();
  });

  it('changes nothing when online and active', () => {
    expect(decideAwayStatus({ current: 'online', idle: false, autoSet: false })).toBeNull();
    expect(decideAwayStatus({ current: 'online', idle: false, autoSet: true })).toBeNull();
  });
});
