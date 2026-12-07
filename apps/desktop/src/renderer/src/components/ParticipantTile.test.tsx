// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeenPeer } from '../lib/peerBoxes';
import { formatStatusLine } from '../lib/customStatus';
import { resetPresence, writePresence } from '../lib/presence';
import { readUserMenu, resetUserMenu } from '../lib/userMenu';
import { resetRemoteMedia } from '../lib/remoteMedia';
import { writeLinkQuality } from '../lib/linkQuality';
import * as natCheck from '../lib/natCheck';
import { readSetting, writeSettings } from '../lib/settings';
import { resetTransmitting, writeTransmitting } from '../lib/transmit';
import { keepWatchable, readVideoSubscriptions } from '../lib/videoSubscriptions';
import { ParticipantTile } from './ParticipantTile';
import { PeerTile } from './PeerTile';

// Called once per tile body render, so it counts them.
vi.mock('../lib/customStatus', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/customStatus')>();
  return { ...real, formatStatusLine: vi.fn(real.formatStatusLine) };
});

const SELF = { displayName: 'Me', isSelf: true, muted: false, cameraOn: false, cameraStream: null, color: '#336699' };

beforeEach(() => {
  // jsdom has no AudioContext: the shared one logs and the tile plays nothing.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resetTransmitting();
  resetRemoteMedia();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ringed = (container: HTMLElement): boolean => container.querySelector('.tile__avatar--speaking') !== null;

describe('the stage marker', () => {
  it('shows the live chip outside the name badge when on stage', () => {
    const { container } = render(<ParticipantTile {...SELF} onStage="screen" />);
    expect(container.querySelector('.tile__live svg')).not.toBeNull();
    expect(container.querySelector('.tile__badge .tile__live')).toBeNull();
  });

  it('plain otherwise', () => {
    const { container } = render(<ParticipantTile {...SELF} />);
    expect(container.querySelector('.tile__live')).toBeNull();
  });

  it('shows the avatar, not the camera, while the camera is on stage', () => {
    const { container } = render(<ParticipantTile {...SELF} cameraOn onStage="camera" />);
    expect(container.querySelector('.tile--video')).toBeNull();
    expect(container.querySelector('.tile__center')).not.toBeNull();
  });
});

describe('the weak-link note', () => {
  const REMOTE = { ...SELF, displayName: 'Sam', isSelf: false, peerId: 'p1' };

  it("shows in the connection corner with the numbers in its tooltip, kept live", () => {
    writeLinkQuality({ p1: { rttMs: 420, loss: 0.07 } });
    const { container } = render(<ParticipantTile {...REMOTE} weak />);
    const note = container.querySelector('.tile__conn--weak');
    expect(note?.getAttribute('title')).toBe('Weak connection to Sam · Ping 420 ms · Loss 7%');
    act(() => writeLinkQuality({ p1: { rttMs: 380, loss: null } }));
    expect(note?.getAttribute('title')).toBe('Weak connection to Sam · Ping 380 ms');
  });

  it('yields to the connection note, and is absent on a link that is not weak', () => {
    const { container } = render(<ParticipantTile {...REMOTE} weak health="recovering" />);
    expect(container.querySelector('.tile__conn--weak')).toBeNull();
    expect(container.querySelector('.tile__conn')).not.toBeNull();
    cleanup();
    expect(render(<ParticipantTile {...REMOTE} />).container.querySelector('.tile__conn')).toBeNull();
  });
});

describe('the connection note', () => {
  const REMOTE = { ...SELF, displayName: 'Sam', isSelf: false };

  it('names a pair that never connected as unreachable and says why in its tooltip', () => {
    const { container } = render(<ParticipantTile {...REMOTE} health="unreachable" />);
    const note = container.querySelector('.tile__conn');
    expect(note?.classList.contains('tile__conn--lost')).toBe(true);
    expect(note?.getAttribute('title')).toMatch(/^Can't connect to Sam directly\. .*another network/);
  });

  it('blames our own network in the unreachable tooltip when the check says strict or blocked', () => {
    const spy = vi.spyOn(natCheck, 'useNatVerdict');
    for (const verdict of ['strict', 'blocked'] as const) {
      spy.mockReturnValue(verdict);
      const { container } = render(<ParticipantTile {...REMOTE} health="unreachable" />);
      expect(container.querySelector('.tile__conn')?.getAttribute('title')).toMatch(/^Your network blocks direct connections/);
      cleanup();
    }
    spy.mockReturnValue('open');
    const { container } = render(<ParticipantTile {...REMOTE} health="unreachable" />);
    expect(container.querySelector('.tile__conn')?.getAttribute('title')).toMatch(/^Can't connect to Sam directly/);
  });

  it.each([
    ['theirs', "Sam needs the current invite code, so you aren't connected"],
    ['ours', 'You need the full invite code to connect to Sam'],
  ] as const)('names who lacks the invite code (%s) with a neutral key marker', (keyGate, title) => {
    const { container } = render(<ParticipantTile {...REMOTE} keyGate={keyGate} health="failed" userId="u1" watchable />);
    const note = container.querySelector('.tile__conn');
    expect(note?.getAttribute('title')).toBe(title);
    expect(note?.getAttribute('aria-label')).toBe(title);
    expect(note?.classList.contains('tile__conn--lost')).toBe(false);
    expect(note?.querySelector('svg.lucide-key-round')).not.toBeNull();
    expect(container.querySelector('.tile__watch')).toBeNull();
  });

  it('keeps the short label as the tooltip for a lost connection', () => {
    const { container } = render(<ParticipantTile {...REMOTE} health="failed" />);
    expect(container.querySelector('.tile__conn')?.getAttribute('title')).toBe('connection lost');
  });
});

describe('a hidden tile', () => {
  it('stays mounted, so a remote tile keeps playing its voice', () => {
    const { container, rerender } = render(<ParticipantTile {...SELF} />);
    const tile = container.querySelector('li.tile');
    rerender(<ParticipantTile {...SELF} hidden />);
    expect(container.querySelector('li.tile')).toBe(tile);
    expect(tile?.hasAttribute('hidden')).toBe(true);
  });
});

describe('the self tile', () => {
  it('rings while we transmit', () => {
    const { container } = render(<ParticipantTile {...SELF} />);
    const transmit = (on: boolean): void => act(() => writeTransmitting(on));
    expect(ringed(container)).toBe(false);

    transmit(true);
    expect(ringed(container)).toBe(true);
    transmit(false);
    expect(ringed(container)).toBe(false);
  });

  it('on camera, rings the corner avatar, which anchors reactions (none in the name pill)', () => {
    const { container } = render(<ParticipantTile {...SELF} cameraOn />);
    expect(container.querySelector('.tile__badge .avatar')).toBeNull();
    const anchors = container.querySelectorAll('[data-reaction-anchor]');
    expect(anchors).toHaveLength(1);
    expect(anchors[0].classList.contains('tile__corner-avatar')).toBe(true);

    act(() => writeTransmitting(true));
    expect(anchors[0].classList.contains('tile__avatar--speaking')).toBe(true);
  });

  it('re-renders on our own edge, and a remote tile beside it does not', () => {
    const commits: Record<string, number> = { self: 0, peer: 0 };
    const onRender = (id: string): void => void (commits[id] += 1);
    render(
      <>
        <Profiler id="self" onRender={onRender}><ParticipantTile {...SELF} /></Profiler>
        <Profiler id="peer" onRender={onRender}><ParticipantTile {...SELF} isSelf={false} displayName="Them" /></Profiler>
      </>,
    );
    commits.self = 0;
    commits.peer = 0;

    act(() => writeTransmitting(true));

    expect(commits).toEqual({ self: 1, peer: 0 });
  });
});

const PEER = { ...SELF, isSelf: false, displayName: 'Them', peerId: 'p1', userId: 'u1' };

describe('the voice-mute button', () => {
  afterEach(() => writeSettings({ peerVolumes: {} }));

  it('mutes the peer for us on click, and restores them on the next', () => {
    const { container } = render(<ParticipantTile {...PEER} />);
    fireEvent.click(container.querySelector('.tile__mute')!);
    expect(readSetting('peerVolumes').u1).toBe(0);
    fireEvent.click(container.querySelector('.tile__mute')!);
    expect(readSetting('peerVolumes').u1).toBe(1);
  });

  it('is marked on while the peer is at volume 0', () => {
    const { container } = render(<ParticipantTile {...PEER} peerVolume={0} />);
    expect(container.querySelector('.tile__mute--on')).not.toBeNull();
  });

  it('is absent on the self tile', () => {
    const { container } = render(<ParticipantTile {...SELF} />);
    expect(container.querySelector('.tile__mute')).toBeNull();
  });
});

describe('the More button', () => {
  it('opens the user menu that right-click opens', () => {
    resetUserMenu();
    writePresence((s) => ({ ...s, status: 'connected' }));
    const { container } = render(<ParticipantTile {...PEER} />);
    fireEvent.click(container.querySelector('.tile__more')!);
    expect(readUserMenu()).toMatchObject({ userId: 'u1', name: 'Them' });
  });

  it('is absent on the self tile', () => {
    const { container } = render(<ParticipantTile {...SELF} />);
    expect(container.querySelector('.tile__more')).toBeNull();
  });
});

describe('watching', () => {
  afterEach(() => keepWatchable([]));

  it('Watch subscribes to the peer, and stop watching drops them', () => {
    const { container, rerender } = render(<ParticipantTile {...PEER} cameraOn watchable />);
    fireEvent.click(container.querySelector('.tile__watch')!);
    expect(readVideoSubscriptions()).toEqual(['u1']);

    rerender(<ParticipantTile {...PEER} cameraOn watchable subscribed />);
    fireEvent.click(container.querySelector('.tile__leave')!);
    expect(readVideoSubscriptions()).toEqual([]);
  });

  it('offers stop watching on a screen-only sharer, whose tile shows no video', () => {
    const { container } = render(<ParticipantTile {...PEER} watchable subscribed />);
    expect(container.querySelector('.tile__leave')).not.toBeNull();
  });
});

describe('the memo', () => {
  afterEach(() => writeSettings({ soundboardMutedUsers: [] }));

  it('skips a PeerTile render that changes nothing the tile shows', () => {
    resetPresence();
    writePresence((s) => ({ ...s, peers: [{ id: 'p1', userId: 'u1', displayName: 'Them', muted: false, speaking: false, cameraOn: false, screenStreamId: null, deafened: false } as SeenPeer] }));
    render(<PeerTile peerId="p1" windowVisible selfDeafened={false} />);
    vi.mocked(formatStatusLine).mockClear();

    act(() => writeSettings({ soundboardMutedUsers: ['someone-else'] }));

    expect(formatStatusLine).not.toHaveBeenCalled();
  });
});

describe('the soundboard mute badge', () => {
  it('shows a slashed beamed-note icon in the name badge', () => {
    const { container } = render(<ParticipantTile {...SELF} isSelf={false} soundboardMuted />);
    expect(container.querySelector('.tile__badge .tile__badge-mute')).not.toBeNull();
  });
});

describe('the change flash', () => {
  const flashes = (c: HTMLElement) => ({
    dot: c.querySelector('.tile__presence-flash'),
    chip: c.querySelector('.tile__status-flash'),
  });

  it('shows nothing for the values the tile mounted with', () => {
    const { container } = render(<ParticipantTile {...SELF} presenceStatus="online" statusText="Busy" />);
    expect(flashes(container)).toEqual({ dot: null, chip: null });
  });

  it('flashes the new presence dot on a change', () => {
    const { container, rerender } = render(<ParticipantTile {...SELF} presenceStatus="online" />);
    rerender(<ParticipantTile {...SELF} presenceStatus="away" />);
    expect(flashes(container).dot?.classList.contains('presence-dot--away')).toBe(true);
  });

  it('flashes a changed status line and not a cleared one', () => {
    const { container, rerender } = render(<ParticipantTile {...SELF} statusText="Busy" />);
    rerender(<ParticipantTile {...SELF} statusText="Lunch" />);
    expect(flashes(container).chip?.textContent).toBe('Lunch');
    rerender(<ParticipantTile {...SELF} statusText="" />);
    expect(flashes(container).chip).toBeNull();
  });
});
