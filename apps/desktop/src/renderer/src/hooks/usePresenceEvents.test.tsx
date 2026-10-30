// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeenPeer } from '../lib/peerBoxes';

const playCue = vi.fn((..._a: unknown[]) => true);
const notify = vi.fn();
const speakPresence = vi.fn();

vi.mock('../lib/sfx', () => ({ playCue: (...a: unknown[]) => playCue(...a) }));
vi.mock('../lib/notify', () => ({ notify: (...a: unknown[]) => notify(...a) }));
vi.mock('../lib/tts', () => ({ speakPresence: (...a: unknown[]) => speakPresence(...a) }));

const { usePresenceEvents } = await import('./usePresenceEvents');
const { PRESENCE_LEAVE_GRACE_MS, PRESENCE_BURST_WINDOW_MS } = await import('../lib/presenceEvents');
const { resetPresence, writePresence } = await import('../lib/presence');
const { writeSetting } = await import('../lib/settings');

const peer = (userId: string, id = `sess-${userId}`): SeenPeer =>
  ({ id, userId, displayName: userId }) as SeenPeer;

const OPTS = {
  currentRoomId: 'general',
  currentRoomName: 'General',
  windowVisible: true,
  windowFocused: false,
};

/** The room as presence reports it. */
const setRoster = (peers: SeenPeer[]): void => act(() => writePresence((s) => ({ ...s, status: 'connected', peers })));

/** Render with a roster, then let the effect settle past the roster-settle guard. */
function mountWith(peers: SeenPeer[]) {
  setRoster(peers);
  const view = renderHook(() => usePresenceEvents(OPTS));
  vi.advanceTimersByTime(5_000); // past ROSTER_SETTLE_MS
  playCue.mockClear();
  notify.mockClear();
  speakPresence.mockClear();
  return view;
}

beforeEach(() => {
  resetPresence();
  writeSetting('presencePulseEnabled', true);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  playCue.mockClear();
  notify.mockClear();
  speakPresence.mockClear();
});

describe('leave grace window', () => {
  /**
   * The slow reconnect path: a half-open socket takes 10-20s for the server
   * heartbeat to notice, so a departure is held and cancelled outright if the
   * same STABLE userId comes back inside the window. Announcing nothing at all
   * is the point, not announcing a leave and then a join.
   */
  it('announces nothing when the same userId returns inside the window', () => {
    const alice = peer('alice');
    const bob = peer('bob');
    mountWith([alice, bob]);

    setRoster([alice]); // bob drops
    vi.advanceTimersByTime(PRESENCE_LEAVE_GRACE_MS - 50);
    // Same userId, NEW session id: exactly what a reconnect looks like.
    setRoster([alice, peer('bob', 'sess-bob-2')]);
    vi.advanceTimersByTime(PRESENCE_LEAVE_GRACE_MS + PRESENCE_BURST_WINDOW_MS + 100);

    expect(playCue).not.toHaveBeenCalled();
    expect(speakPresence).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('announces the leave once the window closes with them still gone', () => {
    const alice = peer('alice');
    const bob = peer('bob');
    mountWith([alice, bob]);

    setRoster([alice]);
    vi.advanceTimersByTime(PRESENCE_LEAVE_GRACE_MS + PRESENCE_BURST_WINDOW_MS + 100);

    expect(playCue).toHaveBeenCalled();
    expect(playCue.mock.calls[0][0]).toBe('leave');
  });

  it('a genuinely new member still announces as a join', () => {
    const alice = peer('alice');
    mountWith([alice]);

    setRoster([alice, peer('carol')]);
    vi.advanceTimersByTime(PRESENCE_BURST_WINDOW_MS + 100);

    expect(playCue.mock.calls.some(([cue]) => cue === 'join')).toBe(true);
  });

  it('names a newcomer by what their name box opened to by the time it speaks', () => {
    const alice = peer('alice');
    mountWith([alice]);

    setRoster([alice, { ...peer('carol'), displayName: 'Someone' }]);
    setRoster([alice, peer('carol')]);
    vi.advanceTimersByTime(PRESENCE_BURST_WINDOW_MS + 100);

    expect(speakPresence.mock.calls[0]?.[0]).toBe('carol joined the room.');
  });

  it('marks an arrival for the pulse and clears it again', () => {
    const alice = peer('alice');
    const view = mountWith([alice]);

    setRoster([alice, peer('carol')]);
    expect(view.result.current.arrivedUserIds.has('carol')).toBe(true);

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(view.result.current.arrivedUserIds.has('carol')).toBe(false);
  });

  it('marks nothing with Highlight arrivals off', () => {
    const alice = peer('alice');
    const view = mountWith([alice]);
    writeSetting('presencePulseEnabled', false);

    setRoster([alice, peer('carol')]);
    expect(view.result.current.arrivedUserIds.size).toBe(0);
  });
});
