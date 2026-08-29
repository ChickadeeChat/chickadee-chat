// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Peer } from '@chickadee/shared';

const playSfx = vi.fn();
const notify = vi.fn();
const speakChatMessage = vi.fn();

vi.mock('../lib/sfx', () => ({ playSfx: (...a: unknown[]) => playSfx(...a) }));
vi.mock('../lib/notify', () => ({ notify: (...a: unknown[]) => notify(...a) }));
vi.mock('../lib/tts', () => ({ speakChatMessage: (...a: unknown[]) => speakChatMessage(...a) }));

const { usePresenceEvents } = await import('./usePresenceEvents');
const { PRESENCE_LEAVE_GRACE_MS, PRESENCE_BURST_WINDOW_MS } = await import('../lib/presenceEvents');

const peer = (userId: string, id = `sess-${userId}`): Peer =>
  ({ id, userId, displayName: userId }) as Peer;

const OPTS = {
  currentRoomId: 'general',
  currentRoomName: 'General',
  connected: true,
  windowVisible: true,
  windowFocused: false,
  sfxEnabled: true,
  sfxVolume: 1,
  sfxJoinEnabled: true,
  sfxLeaveEnabled: true,
  presenceTtsEnabled: true,
  presencePulseEnabled: true,
  presenceNotifyEnabled: true,
};

const sig = (peers: Peer[]) => peers.map((p) => p.userId).sort().join(',');

/** Render with a roster, then let the effect settle past the roster-settle guard. */
function mountWith(peers: Peer[]) {
  const view = renderHook(
    (props: { peers: Peer[] }) =>
      usePresenceEvents({ ...OPTS, peers: props.peers, membersSignature: sig(props.peers) }),
    { initialProps: { peers } },
  );
  vi.advanceTimersByTime(5_000); // past ROSTER_SETTLE_MS
  playSfx.mockClear();
  notify.mockClear();
  speakChatMessage.mockClear();
  return view;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  playSfx.mockClear();
  notify.mockClear();
  speakChatMessage.mockClear();
});

describe('leave grace window', () => {
  /**
   * The slow reconnect path: a half-open socket takes 10-20s for the server
   * heartbeat to notice, so a departure is held and cancelled outright if the
   * same STABLE userId comes back inside the window. Announcing nothing at all
   * is the point — not announcing a leave and then a join.
   */
  it('announces nothing when the same userId returns inside the window', () => {
    const alice = peer('alice');
    const bob = peer('bob');
    const view = mountWith([alice, bob]);

    view.rerender({ peers: [alice] }); // bob drops
    vi.advanceTimersByTime(PRESENCE_LEAVE_GRACE_MS - 50);
    // Same userId, NEW session id — exactly what a reconnect looks like.
    view.rerender({ peers: [alice, peer('bob', 'sess-bob-2')] });
    vi.advanceTimersByTime(PRESENCE_LEAVE_GRACE_MS + PRESENCE_BURST_WINDOW_MS + 100);

    expect(playSfx).not.toHaveBeenCalled();
    expect(speakChatMessage).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('announces the leave once the window closes with them still gone', () => {
    const alice = peer('alice');
    const bob = peer('bob');
    const view = mountWith([alice, bob]);

    view.rerender({ peers: [alice] });
    vi.advanceTimersByTime(PRESENCE_LEAVE_GRACE_MS + PRESENCE_BURST_WINDOW_MS + 100);

    expect(playSfx).toHaveBeenCalled();
    expect(playSfx.mock.calls[0][0]).toBe('leave');
  });

  it('a genuinely new member still announces as a join', () => {
    const alice = peer('alice');
    const view = mountWith([alice]);

    view.rerender({ peers: [alice, peer('carol')] });
    vi.advanceTimersByTime(PRESENCE_BURST_WINDOW_MS + 100);

    expect(playSfx.mock.calls.some(([cue]) => cue === 'join')).toBe(true);
  });

  it('marks an arrival for the pulse and clears it again', () => {
    const alice = peer('alice');
    const view = mountWith([alice]);

    view.rerender({ peers: [alice, peer('carol')] });
    expect(view.result.current.arrivedUserIds.has('carol')).toBe(true);

    vi.advanceTimersByTime(10_000);
    view.rerender({ peers: [alice, peer('carol')] });
    expect(view.result.current.arrivedUserIds.has('carol')).toBe(false);
  });
});
