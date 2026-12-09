// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { Profiler } from 'react';
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react';
import { defaultSettings, type ClientMessage, type ServerMessage, type SoundboardLibrary, type SoundboardLibraryClip } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { subscribeSoundboardLibrary } from '../lib/soundboardLibrary';
import { resetPresence, writePresence } from '../lib/presence';
import { readSetting, writeSettings } from '../lib/settings';
import { applyPresenceUpdate } from '../hooks/presenceReducer';
import { useSoundboardSync, type SoundboardSyncArgs } from '../hooks/useSoundboardSync';
import { FakeDataChannel, installRtcFakes, lastPeerConnection } from '../webrtc/rtcFakes';
import { SOUNDBOARD_SYNC_STARTUP_DELAY_MS } from '../webrtc/soundboardSyncPolicy';
import { resolveSoundboardIcon } from '../lib/soundboardIcons';
import { readOpenModal, resetModals } from '../lib/modals';
import { SoundboardPanel } from './SoundboardPanel';
vi.mock('../lib/spaceCipher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/spaceCipher')>()),
  allowsDirectLink: () => true,
  // Sealing is proved in spaceCipher.test.ts: here a box is the payload's JSON, and junk opens to null.
  sealSignal: (_to: string, _type: string, _requestId: string | null, payload: object, send: (box: string) => void) => send(JSON.stringify(payload)),
  openSignal: (_from: string, _type: string, _requestId: string | null, box: string, deliver: (payload: object | null) => void) => {
    try {
      deliver(JSON.parse(box) as object);
    } catch {
      deliver(null);
    }
  },
}));

// A tile resolves its glyph on every render, so these calls are the render probe.
vi.mock('../lib/soundboardIcons', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/soundboardIcons')>();
  return { ...real, resolveSoundboardIcon: vi.fn(real.resolveSoundboardIcon) };
});

// The panel reads the library mirror, which connects once per file: this
// captures its push so each test can hand it the library it needs.
let pushLibrary: (library: SoundboardLibrary) => void = () => {};

/** The clip cache as main holds it: what is on disk, and the two pushes it sends. */
const disk = new Set<string>();
const added = new Set<(hash: string) => void>();
const cleared = new Set<() => void>();
const soundboard = {
  listLibrary: () => Promise.resolve({ clips: [], groups: [] }),
  onLibraryChanged: (receive: (library: SoundboardLibrary) => void) => {
    pushLibrary = receive;
    return () => {};
  },
  cache: {
    hasMany: vi.fn(async (hashes: string[]) => hashes.map((hash) => disk.has(hash))),
    beginWrite: vi.fn(async () => true),
    writeChunk: vi.fn(async () => {}),
    endWrite: vi.fn(async (hash: string) => {
      disk.add(hash);
      for (const listener of added) listener(hash);
    }),
    abortWrite: vi.fn(async () => {}),
    onAdded: (listener: (hash: string) => void) => {
      added.add(listener);
      return () => added.delete(listener);
    },
  },
  storage: {
    onCleared: (listener: () => void) => {
      cleared.add(listener);
      return () => cleared.delete(listener);
    },
  },
};

function clearSynced(): void {
  disk.clear();
  for (const listener of cleared) listener();
}

beforeAll(() => {
  window.chickadee = { soundboard } satisfies BridgeStub as unknown as typeof window.chickadee;
  subscribeSoundboardLibrary(() => {});
});

beforeEach(() => {
  resetPresence();
  writeSettings({
    displayName: 'Alice',
    soundboardPresetsEnabled: true,
    soundboardCustomEnabled: true,
    soundboardIconsEnabled: true,
    soundboardLabelsEnabled: true,
    soundboardShowPeerIcons: false,
    soundboardKeybindDisplay: 'off',
    soundboardHotkeys: [],
    soundboardMutedUsers: [],
    soundboardMuted: false,
    soundboardVolume: 0.5,
  });
});

afterEach(() => {
  cleanup();
  disk.clear();
});

const baseProps = {
  selfAccent: '#ff6700',
  soundboard: {
    triggerClip: vi.fn(),
    stopAll: vi.fn(),
    subscribeRests: () => () => {},
    block: null,
    availability: { of: () => 'unavailable' as const, subscribe: () => () => {}, version: () => 0 },
  },
};

const HASH = 'a'.repeat(64);
const bob = {
  id: 'peer-1',
  userId: 'user-bob',
  displayName: 'Bob',
  accentColor: '#33ccff',
  soundboardClips: [{ hash: HASH, name: 'Bob Clip', durationMs: 1000, sizeBytes: 4, group: 'g' }],
} as unknown as SeenPeer;
const bobInTheRoom = (): void => writePresence((s) => ({ ...s, peers: [bob] }));

const bobTile = (container: HTMLElement): HTMLButtonElement =>
  [...container.querySelectorAll<HTMLButtonElement>('.soundboard-panel__tile')].find((tile) =>
    tile.textContent?.includes('Bob Clip'),
  )!;

describe('SoundboardPanel', () => {
  afterEach(() => {
    act(() => pushLibrary({ clips: [], groups: [] }));
    resetModals();
  });

  it('opens settings from the cog inside the search bar', () => {
    render(<SoundboardPanel {...baseProps} />);
    fireEvent.click(screen.getByLabelText('Search and settings'));

    const btn = screen.getByLabelText<HTMLButtonElement>('Soundboard settings');
    expect(btn.getAttribute('title')).toBe('Soundboard settings');

    fireEvent.click(btn);
    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'soundboard' });
  });

  it('unfolds the search over the whole header row, and one Escape closes it and clears the query', () => {
    const ownClips: SoundboardLibraryClip[] = ['a', 'b'].flatMap((g) =>
      [0, 1].map((i) => ({
        hash: `hash-${g}${i}`,
        name: `Clip ${g}${i}`,
        durationMs: 1000,
        sizeBytes: 1024,
        groupId: g,
        shared: true,
      })),
    );
    act(() => pushLibrary({ clips: ownClips, groups: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }] }));

    const { container } = render(<SoundboardPanel {...baseProps} onStartDrag={vi.fn()} />);
    expect(container.querySelector('.soundboard-panel__bank')).not.toBeNull();

    fireEvent.click(screen.getByLabelText('Search and settings'));
    const input = container.querySelector<HTMLInputElement>('.panel-search .search-field__input')!;
    expect(document.activeElement).toBe(input);
    expect(container.querySelector('.soundboard-panel__bank')).toBeNull();
    expect(screen.queryByLabelText('Search and settings')).toBeNull();
    expect(screen.getByLabelText('Soundboard settings')).toBeTruthy();

    fireEvent.change(input, { target: { value: 'zzzz-no-such-sound' } });
    expect(screen.getByText('No sounds match that search.')).toBeTruthy();

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(container.querySelector('.panel-search')).toBeNull();
    expect(container.querySelector('.soundboard-panel__bank')).not.toBeNull();
    expect(screen.getByLabelText('Search and settings')).toBeTruthy();
    expect(screen.queryByText('No sounds match that search.')).toBeNull();
  });

  it('renders section mute button for peer and toggles muted class on click', () => {
    bobInTheRoom();
    const { container } = render(<SoundboardPanel {...baseProps} />);

    const muteBtn = container.querySelector<HTMLButtonElement>('.soundboard-panel__section-mute');
    expect(muteBtn).not.toBeNull();
    expect(muteBtn?.classList.contains('soundboard-panel__section-mute--on')).toBe(false);
    expect(muteBtn?.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(muteBtn!);
    expect(muteBtn?.classList.contains('soundboard-panel__section-mute--on')).toBe(true);
    expect(muteBtn?.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(muteBtn!);
    expect(muteBtn?.classList.contains('soundboard-panel__section-mute--on')).toBe(false);
    expect(muteBtn?.getAttribute('aria-pressed')).toBe('false');
  });

  describe('bottom bar', () => {
    const withBlock = (block: 'muted' | 'room-off' | null) => ({
      ...baseProps,
      soundboard: { ...baseProps.soundboard, block },
    });

    it('stops everything for everyone from the Stop button', () => {
      const stopAll = vi.fn();
      render(<SoundboardPanel {...baseProps} soundboard={{ ...baseProps.soundboard, stopAll }} />);
      fireEvent.click(screen.getByLabelText('Stop all sounds for everyone'));
      expect(stopAll).toHaveBeenCalledTimes(1);
    });

    it('disables Stop only when the room has the soundboard off', () => {
      const { unmount } = render(<SoundboardPanel {...withBlock('room-off')} />);
      expect(screen.getByLabelText<HTMLButtonElement>('Stop all sounds for everyone').disabled).toBe(true);
      unmount();
      render(<SoundboardPanel {...withBlock('muted')} />);
      expect(screen.getByLabelText<HTMLButtonElement>('Stop all sounds for everyone').disabled).toBe(false);
    });

    it('toggles the muted setting and shows the muted state', () => {
      render(<SoundboardPanel {...baseProps} />);
      const btn = screen.getByLabelText('Mute soundboard');
      expect(btn.classList.contains('ctrl-btn--muted')).toBe(false);

      fireEvent.click(btn);
      expect(readSetting('soundboardMuted')).toBe(true);
      const unmute = screen.getByLabelText('Unmute soundboard');
      expect(unmute.classList.contains('ctrl-btn--muted')).toBe(true);
      expect(unmute.getAttribute('aria-pressed')).toBe('true');
    });

    it('unmutes when the slider moves while muted', () => {
      writeSettings({ soundboardMuted: true });
      const { container } = render(<SoundboardPanel {...baseProps} />);
      fireEvent.change(container.querySelector<HTMLInputElement>('.soundboard-bar input[type="range"]')!, {
        target: { value: '0.8' },
      });
      expect(readSetting('soundboardVolume')).toBe(0.8);
      expect(readSetting('soundboardMuted')).toBe(false);
    });

    it('shows muted at volume 0, and unmuting there restores the default volume', () => {
      writeSettings({ soundboardVolume: 0, soundboardMuted: false });
      render(<SoundboardPanel {...baseProps} />);
      const btn = screen.getByLabelText('Unmute soundboard');
      expect(btn.getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(btn);
      expect(readSetting('soundboardVolume')).toBe(defaultSettings().soundboardVolume);
      expect(readSetting('soundboardMuted')).toBe(false);
    });

    it('says why a resting Stop is refused', () => {
      let rest: ((key: string, untilMs: number) => void) | undefined;
      const subscribeRests = (listener: (key: string, untilMs: number) => void) => {
        rest = listener;
        return () => {};
      };
      render(<SoundboardPanel {...baseProps} soundboard={{ ...baseProps.soundboard, subscribeRests }} />);
      act(() => rest?.('stop', Date.now() + 5_000));
      const stop = screen.getByLabelText<HTMLButtonElement>('Stop all sounds for everyone');
      expect(stop.disabled).toBe(true);
      expect(stop.title).toBe('Stop is resting for a moment.');
    });
  });

  it('renders bank pills with active and partial state classes', () => {
    const ownClips: SoundboardLibraryClip[] = [
      { hash: 'h-1', name: 'Clip 1', durationMs: 1000, sizeBytes: 1024, groupId: 'g1', shared: true },
      { hash: 'h-2', name: 'Clip 2', durationMs: 1000, sizeBytes: 1024, groupId: 'g1', shared: false },
      { hash: 'h-3', name: 'Clip 3', durationMs: 1000, sizeBytes: 1024, groupId: 'g2', shared: true },
    ];
    act(() =>
      pushLibrary({
        clips: ownClips,
        groups: [
          { id: 'g1', name: 'Group 1' },
          { id: 'g2', name: 'Group 2' },
        ],
      }),
    );

    const { container } = render(<SoundboardPanel {...baseProps} />);
    const banks = container.querySelectorAll<HTMLButtonElement>('.soundboard-panel__bank');
    expect(banks).toHaveLength(2);

    expect(banks[0].classList.contains('seg-btn--soundboard-partial')).toBe(true);
    expect(banks[0].classList.contains('seg-btn--soundboard-active')).toBe(false);

    expect(banks[1].classList.contains('seg-btn--soundboard-active')).toBe(true);
    expect(banks[1].classList.contains('seg-btn--soundboard-partial')).toBe(false);
  });

  it('right-clicking a bank chip offers Add sound and Edit in Settings, and the latter opens that group', () => {
    const ownClips: SoundboardLibraryClip[] = ['g1', 'g2'].map((g) => ({
      hash: `h-${g}`,
      name: `Clip ${g}`,
      durationMs: 1000,
      sizeBytes: 1024,
      groupId: g,
      shared: true,
    }));
    act(() => pushLibrary({ clips: ownClips, groups: [{ id: 'g1', name: 'Group 1' }, { id: 'g2', name: 'Group 2' }] }));

    const { container } = render(<SoundboardPanel {...baseProps} />);
    fireEvent.contextMenu(container.querySelectorAll('.soundboard-panel__bank')[1]);

    expect(screen.getByText('Add sound…', { selector: 'button' })).toBeTruthy();
    expect(screen.queryByText('Soundboard settings')).toBeNull();
    fireEvent.click(screen.getByText('Edit in Settings…'));
    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'soundboard', row: 'soundboard-group-g2' });
    expect(screen.queryByText('Edit in Settings…')).toBeNull();
  });

  it("commits nothing when a peer's speaking changes", () => {
    bobInTheRoom();
    let commits = 0;
    render(
      <Profiler id="panel" onRender={() => void (commits += 1)}>
        <SoundboardPanel {...baseProps} />
      </Profiler>,
    );
    commits = 0;

    act(() =>
      writePresence((s) =>
        applyPresenceUpdate(s, { type: 'speaking-state', from: 'peer-1', speaking: true } as ServerMessage),
      ),
    );

    expect(commits).toBe(0);
  });
});

// The panel as App mounts it: fed by the real sync hook, over fake RTC and the
// cache mock above, so what a tile says is pinned end to end.
describe('SoundboardPanel over its sync', () => {
  let restoreRtc: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    restoreRtc = installRtcFakes();
    vi.clearAllMocks();
    bobInTheRoom();
  });
  afterEach(() => {
    restoreRtc();
    vi.useRealTimers();
  });

  const flush = (ms = 1): Promise<void> =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  function mount() {
    const sent: ClientMessage[] = [];
    let listener: ((message: ServerMessage) => void) | null = null;
    const args: SoundboardSyncArgs = {
      send: (message) => void sent.push(message as ClientMessage),
      subscribe: (l) => {
        listener = l;
        return () => {
          listener = null;
        };
      },
      iceServers: [],
      enabled: true,
      customEnabled: true,
      activeOwnHashes: new Set(),
    };
    let hostRenders = 0;
    function Host({ open }: { open: boolean }): React.JSX.Element | null {
      hostRenders += 1;
      const sync = useSoundboardSync(args);
      return open ? <SoundboardPanel {...baseProps} soundboard={{ ...baseProps.soundboard, availability: sync.availability }} /> : null;
    }
    const view = render(<Host open />);
    const deliver = (msg: Record<string, unknown>): void => {
      act(() => listener?.({ from: 'peer-1', ...msg } as unknown as ServerMessage));
    };
    const requests = () =>
      sent.filter((m) => m.type === 'soundboard-fetch-request') as (ClientMessage & { requestId: string })[];
    // One clip over one link, the way the pull receives it.
    const land = async (requestId: string): Promise<void> => {
      deliver({ type: 'soundboard-fetch-signal', requestId, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'x' } }) });
      await flush();
      const dc = new FakeDataChannel(requestId);
      act(() => lastPeerConnection().ondatachannel?.({ channel: dc }));
      dc.readyState = 'open';
      dc.deliver(new ArrayBuffer(4));
      dc.deliverControl({ t: 'done' });
      await flush();
    };
    return {
      tile: () => bobTile(view.container),
      count: () => view.container.querySelector('.soundboard-panel__section-count')?.textContent ?? null,
      setOpen: (open: boolean) => view.rerender(<Host open={open} />),
      hostRenders: () => hostRenders,
      deliver,
      requests,
      land,
    };
  }

  const NOT_AVAILABLE = 'Bob Clip · not available from this peer yet';
  const SYNCING = 'Bob Clip · syncing…';

  it('lights a clip already on disk before any pull starts', async () => {
    disk.add(HASH);
    const m = mount();
    await flush();
    expect(m.tile().disabled).toBe(false);

    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.requests()).toEqual([]);
  });

  it('says a missing clip is not available, then syncing, then plays it once it lands', async () => {
    const m = mount();
    await flush();
    expect(m.tile().disabled).toBe(true);
    expect(m.tile().title).toBe(NOT_AVAILABLE);

    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [req] = m.requests();
    expect(m.tile().title).toBe(SYNCING);
    expect(m.count()).toBe('0/1');

    await m.land(req.requestId);
    expect(m.tile().disabled).toBe(false);
    expect(m.tile().title).toBe('Bob Clip');
    expect(m.count()).toBeNull();
  });

  it('dims a synced clip on Clear synced sounds, and asks for it again', async () => {
    disk.add(HASH);
    const m = mount();
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.tile().disabled).toBe(false);

    await act(async () => clearSynced());
    await flush();
    expect(m.tile().title).toBe(NOT_AVAILABLE);

    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.requests()).toHaveLength(1);
    expect(m.tile().title).toBe(SYNCING);
  });

  it('says a declined clip is not available', async () => {
    const m = mount();
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [req] = m.requests();
    m.deliver({ type: 'soundboard-fetch-cancel', requestId: req.requestId, reason: 'busy' });
    await flush();
    expect(m.tile().title).toBe(NOT_AVAILABLE);
    expect(m.count()).toBeNull();
  });

  it('probes nothing when a clip lands or the panel opens', async () => {
    const m = mount();
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [req] = m.requests();
    const probes = soundboard.cache.hasMany.mock.calls.length;

    await m.land(req.requestId);
    m.setOpen(false);
    m.setOpen(true);
    await flush();

    expect(soundboard.cache.hasMany.mock.calls.length).toBe(probes);
    expect(m.tile().disabled).toBe(false);
  });

  // The sync runs in App, so a render there per clip re-renders the whole shell.
  it('re-renders the panel on sync progress, never what hosts the sync', async () => {
    const m = mount();
    await flush();
    const renders = m.hostRenders();

    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [req] = m.requests();
    expect(m.tile().title).toBe(SYNCING);
    await m.land(req.requestId);
    expect(m.tile().disabled).toBe(false);

    expect(m.hostRenders()).toBe(renders);
  });

  it('re-renders only the tile that changed when a clip lands', async () => {
    // Pads with peer icons shown: Bob's tile holds its fallback glyph, so its own re-render shows too.
    writeSettings({ soundboardShowPeerIcons: true, soundboardLabelsEnabled: false });
    const m = mount();
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [req] = m.requests();
    const resolved = vi.mocked(resolveSoundboardIcon);
    resolved.mockClear();

    await m.land(req.requestId);

    // Bob's clip has no icon; every preset has one.
    expect(resolved.mock.calls.length).toBeGreaterThan(0);
    expect(resolved.mock.calls.every(([icon]) => icon === undefined)).toBe(true);
  });
});
