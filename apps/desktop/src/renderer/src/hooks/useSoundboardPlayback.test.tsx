// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NonMirrorMessage, ServerMessage } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { resetPresence, writePresence } from '../lib/presence';
import { writeSettings } from '../lib/settings';
import { joinRoom, leaveRoom, resetCurrentRoom } from '../lib/currentRoom';
import { clearDecodedCache, stopClips, type SoundboardClipSource } from '../lib/soundboardPlayer';
import { STOP_COLOR, STOP_GLYPH } from '../lib/floatReactions';
import { resolveAccentColor } from '../lib/userColors';
import { BOARD_REST, STOP_REST } from '../lib/soundboardTriggers';
import { useSoundboardPlayback, type SoundboardPlaybackArgs } from './useSoundboardPlayback';

const spawnFloat = vi.hoisted(() => vi.fn());
vi.mock('../lib/floatParticles', () => ({ spawn: spawnFloat }));

/**
 * The player, faked: a started clip stays a live voice until `endAll`, and a
 * clip in `missing` never starts (the cache miss). The only part of this file
 * that knows how the hook counts voices.
 */
const player = vi.hoisted(() => {
  /** Each live voice's end, with the clipRef it plays and the tag its press carried. */
  const live = new Map<() => void, { ref: string; tag?: string }>();
  return {
    played: [] as string[],
    missing: new Set<string>(),
    stops: 0,
    live,
    endAll: (): void => {
      for (const end of [...live.keys()]) end();
    },
    /** The refs still sounding. */
    sounding: (): string[] => [...live.values()].map((v) => v.ref),
  };
});

vi.mock('../lib/soundboardPlayer', () => ({
  activeVoices: () => player.live.size,
  clearDecodedCache: vi.fn(),
  playClip: vi.fn(async (clipId: string, source: string, _preview?: boolean, _slice?: unknown, tag?: string) => {
    if (player.missing.has(clipId)) {
      const at = player.stops;
      await Promise.resolve();
      return player.stops === at ? 'missing' : 'stopped';
    }
    player.played.push(`${source}:${clipId}`);
    const end = (): void => {
      player.live.delete(end);
    };
    player.live.set(end, { ref: `${source}:${clipId}`, tag });
    return 'started';
  }),
  stopClips: vi.fn((match: (ref: string, tag: string | undefined) => boolean = () => true) => {
    player.stops += 1;
    for (const [end, v] of [...player.live]) if (match(v.ref, v.tag)) end();
  }),
}));

let cacheAdded: ((hash: string) => void) | null = null;
let storageCleared: (() => void) | null = null;

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      cache: {
        onAdded: (listener: (hash: string) => void) => {
          cacheAdded = listener;
          return () => {
            cacheAdded = null;
          };
        },
      },
      storage: {
        onCleared: (listener: () => void) => {
          storageCleared = listener;
          return () => {
            storageCleared = null;
          };
        },
      },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});

const T0 = 1_000_000;
const SELF_COLOR = '#ff6700';

beforeEach(() => {
  resetPresence();
  writeSettings({ soundboardVolume: 1, soundboardMutedUsers: [], soundboardShowPeerIcons: true });
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.clearAllMocks();
  player.played.length = 0;
  player.missing.clear();
  player.stops = 0;
  player.live.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const peer = (id: string, userId: string, hashes: string[] = [], accentColor = '#3366ff') =>
  ({
    id,
    userId,
    accentColor,
    soundboardClips: hashes.map((hash) => ({ hash, name: hash, durationMs: 100, sizeBytes: 4, group: 'g', ...(hash === 'h-bell' ? { icon: 'bell' } : {}) })),
  }) as unknown as SeenPeer;

const ada = peer('peer-ada', 'user-ada', ['h1']);

type Props = Partial<SoundboardPlaybackArgs>;

/** `peers` is the room as presence reports it; the rest are the hook's own arguments. */
function mount({ peers = [ada], ...initial }: Props & { peers?: SeenPeer[] } = {}) {
  writePresence((s) => ({ ...s, peers }));
  let listener: ((message: ServerMessage) => void) | null = null;
  const sent: NonMirrorMessage[] = [];
  const hook = renderHook(
    (props: Props) =>
      useSoundboardPlayback({
        subscribe: (l) => {
          listener = l;
          return () => {
            listener = null;
          };
        },
        send: (m) => {
          sent.push(m);
        },
        enabled: true,
        blocked: false,
        roomOff: false,
        customEnabled: true,
        activeOwnHashes: new Set<string>(),
        selfColor: SELF_COLOR,
        ...props,
      }),
    { initialProps: initial },
  );
  const rests: [string, number][] = [];
  hook.result.current.subscribeRests((key, untilMs) => rests.push([key, untilMs]));
  const press = (source: SoundboardClipSource, clipId: string): void =>
    act(() => hook.result.current.triggerClip(source, clipId));
  const deliver = (from: string, source: SoundboardClipSource, clipId: string): void =>
    act(() => listener?.({ type: 'soundboard-trigger', from, source, clipId }));
  const stop = (): void => act(() => hook.result.current.stopAll());
  const deliverStop = (from: string): void => act(() => listener?.({ type: 'soundboard-stop', from }));
  return { hook, sent, spawnFloat, rests, press, deliver, stop, deliverStop };
}

/** Lets a play's promise settle, so a press that found no bytes is held. */
const settle = (): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

const later = (ms: number): void => {
  vi.advanceTimersByTime(ms);
};

/** One press from each of six other people, filling every voice. */
function fillVoices(deliver: (from: string, source: SoundboardClipSource, clipId: string) => void): void {
  for (let i = 0; i < 6; i += 1) deliver(`peer-${i}`, 'preset', `fill-${i}`);
}
const fillers = Array.from({ length: 6 }, (_, i) => peer(`peer-${i}`, `user-${i}`));

describe('our own press', () => {
  it('plays, raises our own note, sends the trigger and reports both rests', () => {
    const { press, sent, spawnFloat, rests } = mount();
    press('preset', 'air-horn');
    expect(player.played).toEqual(['preset:air-horn']);
    expect(spawnFloat).toHaveBeenCalledWith(expect.any(String), 'self', 'note', SELF_COLOR, 'megaphone');
    expect(sent).toEqual([{ type: 'soundboard-trigger', source: 'preset', clipId: 'air-horn' }]);
    expect(rests).toHaveLength(2);
    expect(rests).toEqual(expect.arrayContaining([[BOARD_REST, T0 + 800], ['preset:air-horn', T0 + 6_000]]));
  });

  it('is silent while a moderator has blocked it', () => {
    const { press, sent, spawnFloat, rests } = mount({ blocked: true });
    press('preset', 'air-horn');
    expect(player.played).toEqual([]);
    expect(sent).toEqual([]);
    expect(spawnFloat).not.toHaveBeenCalled();
    expect(rests).toEqual([]);
  });

  it('is silent while the soundboard is off', () => {
    const { press, sent, spawnFloat } = mount({ enabled: false });
    press('preset', 'air-horn');
    expect(player.played).toEqual([]);
    expect(sent).toEqual([]);
    expect(spawnFloat).not.toHaveBeenCalled();
  });

  it('refuses a second clip inside the floor and reports the board rest', () => {
    const { press, sent, spawnFloat, rests } = mount();
    press('preset', 'a');
    later(100);
    press('preset', 'b');
    expect(player.played).toEqual(['preset:a']);
    expect(sent).toHaveLength(1);
    expect(spawnFloat).toHaveBeenCalledTimes(1);
    expect(rests.slice(2)).toEqual([[BOARD_REST, T0 + 800]]);
  });

  it("refuses a repeat of one clip and reports that clip's rest", () => {
    const { press, sent, spawnFloat, rests } = mount();
    press('preset', 'a');
    later(1_000);
    press('preset', 'a');
    expect(player.played).toEqual(['preset:a']);
    expect(sent).toHaveLength(1);
    expect(spawnFloat).toHaveBeenCalledTimes(1);
    expect(rests.slice(2)).toEqual([['preset:a', T0 + 6_000]]);
  });

  it('refuses a press while six voices are sounding', () => {
    const { press, deliver, sent } = mount({ peers: fillers });
    fillVoices(deliver);
    press('preset', 'air-horn');
    expect(player.played).not.toContain('preset:air-horn');
    expect(sent).toEqual([]);
  });
});

describe('a listener that subscribes late', () => {
  it('hears every rest still running', () => {
    const { press, deliver, hook } = mount();
    press('preset', 'a');
    deliver('peer-ada', 'preset', 'b');
    later(500);
    const late: [string, number][] = [];
    hook.result.current.subscribeRests((key, untilMs) => late.push([key, untilMs]));
    expect(late).toEqual([
      ['preset:a', T0 + 6_000],
      ['preset:b', T0 + 6_000],
      [BOARD_REST, T0 + 800],
    ]);
  });
});

describe("a peer's press", () => {
  it("plays with a note off the sender in their accent and the clip's icon, and rests the clip for us", () => {
    const { deliver, sent, spawnFloat, rests } = mount();
    deliver('peer-ada', 'preset', 'air-horn');
    expect(player.played).toEqual(['preset:air-horn']);
    expect(spawnFloat).toHaveBeenCalledWith(expect.any(String), 'peer-ada', 'note', resolveAccentColor('#3366ff', 'user-ada'), 'megaphone');
    expect(sent).toEqual([]);
    expect(rests).toEqual([['preset:air-horn', T0 + 6_000]]);
  });

  it("shows a custom clip's icon from its sender, and a plain note once peer icons are hidden", () => {
    const { deliver, spawnFloat } = mount({ peers: [peer('peer-ada', 'user-ada', ['h-bell'])] });
    deliver('peer-ada', 'custom', 'h-bell');
    expect(spawnFloat).toHaveBeenLastCalledWith(expect.any(String), 'peer-ada', 'note', expect.any(String), 'bell');
    writeSettings({ soundboardShowPeerIcons: false });
    later(6_000);
    deliver('peer-ada', 'custom', 'h-bell');
    expect(spawnFloat).toHaveBeenCalledTimes(2);
    expect(spawnFloat).toHaveBeenLastCalledWith(expect.any(String), 'peer-ada', 'note', expect.any(String), undefined);
  });

  it('is dropped while the soundboard is off', () => {
    const { deliver, spawnFloat } = mount({ enabled: false });
    deliver('peer-ada', 'preset', 'air-horn');
    expect(player.played).toEqual([]);
    expect(spawnFloat).not.toHaveBeenCalled();
  });

  it('drops a custom clip while custom clips are off, and still plays a preset', () => {
    const { deliver } = mount({ customEnabled: false });
    deliver('peer-ada', 'custom', 'h1');
    deliver('peer-ada', 'preset', 'air-horn');
    expect(player.played).toEqual(['preset:air-horn']);
  });

  it('drops a custom clip nobody in the room advertises', () => {
    const { deliver, spawnFloat } = mount();
    deliver('peer-ada', 'custom', 'unknown');
    expect(player.played).toEqual([]);
    expect(spawnFloat).not.toHaveBeenCalled();
  });

  it('plays a clip of ours that someone else fired, which the roster cannot vouch for', () => {
    const { deliver } = mount({ activeOwnHashes: new Set(['mine']) });
    deliver('peer-ada', 'custom', 'mine');
    expect(player.played).toEqual(['custom:mine']);
  });

  it('drops a sender whose sounds we muted, leaving the clip unrested', () => {
    writeSettings({ soundboardMutedUsers: ['user-ada'] });
    const { deliver, spawnFloat, rests } = mount();
    deliver('peer-ada', 'preset', 'air-horn');
    expect(player.played).toEqual([]);
    expect(spawnFloat).not.toHaveBeenCalled();
    expect(rests).toEqual([]);
  });

  it('rests a clip for our own press', () => {
    const { deliver, press, sent, rests } = mount();
    deliver('peer-ada', 'preset', 'a');
    later(1_000);
    press('preset', 'a');
    expect(player.played).toEqual(['preset:a']);
    expect(sent).toEqual([]);
    expect(rests.at(-1)).toEqual(['preset:a', T0 + 6_000]);
  });

  it('is dropped inside the rest our own press started', () => {
    const { deliver, press, spawnFloat } = mount();
    press('preset', 'a');
    later(1_000);
    deliver('peer-ada', 'preset', 'a');
    expect(player.played).toEqual(['preset:a']);
    expect(spawnFloat).toHaveBeenCalledTimes(1);
  });

  it("keys the sender's bucket on their userId, so a new session refills nothing", () => {
    const { deliver } = mount({ peers: [ada, peer('peer-ada-2', 'user-ada'), peer('peer-bo', 'user-bo')] });
    for (let i = 0; i < 6; i += 1) {
      deliver('peer-ada', 'preset', `a-${i}`);
      player.endAll();
      later(250);
    }
    deliver('peer-ada-2', 'preset', 'a-6');
    deliver('peer-bo', 'preset', 'b-0');
    expect(player.played).toHaveLength(7);
    expect(player.played).not.toContain('preset:a-6');
    expect(player.played).toContain('preset:b-0');
  });

  it('is dropped while six voices are sounding, and plays once one ends', () => {
    const { deliver, spawnFloat } = mount({ peers: [...fillers, ada] });
    fillVoices(deliver);
    deliver('peer-ada', 'preset', 'late');
    expect(player.played).not.toContain('preset:late');
    expect(spawnFloat).toHaveBeenCalledTimes(6);
    player.endAll();
    later(250);
    deliver('peer-ada', 'preset', 'later');
    expect(player.played).toContain('preset:later');
  });
});

describe('a refused peer press', () => {
  const restedKeys = (rests: [string, number][]): string[] => rests.map(([key]) => key);

  it("leaves the clip unrested when the sender's bucket refuses it", () => {
    const { deliver, press, rests } = mount();
    deliver('peer-ada', 'preset', 'a');
    later(100);
    deliver('peer-ada', 'preset', 'b');
    expect(player.played).toEqual(['preset:a']);
    expect(restedKeys(rests)).not.toContain('preset:b');
    press('preset', 'b');
    expect(player.played).toEqual(['preset:a', 'preset:b']);
  });

  it('leaves the clip unrested when our voice cap refuses it', () => {
    const { deliver, press, rests } = mount({ peers: [...fillers, ada] });
    fillVoices(deliver);
    deliver('peer-ada', 'preset', 'x');
    expect(restedKeys(rests)).not.toContain('preset:x');
    player.endAll();
    press('preset', 'x');
    expect(player.played).toContain('preset:x');
  });

  it('costs the sender no token when our voice cap refuses it', () => {
    const { deliver } = mount({ peers: [...fillers, ada] });
    fillVoices(deliver);
    deliver('peer-ada', 'preset', 'refused');
    player.endAll();
    for (let i = 0; i < 6; i += 1) {
      later(250);
      deliver('peer-ada', 'preset', `a-${i}`);
      player.endAll();
    }
    expect(player.played.filter((clip) => clip.startsWith('preset:a-'))).toHaveLength(6);
  });
});

describe('a press that found no bytes', () => {
  /** Ada fires h1 before this device holds it; returns once the press is held. */
  async function held(props: Props & { peers?: SeenPeer[] } = {}) {
    const mounted = mount(props);
    player.missing.add('h1');
    mounted.deliver('peer-ada', 'custom', 'h1');
    await settle();
    player.missing.delete('h1');
    return mounted;
  }

  it('replays when its bytes land, with a fresh note, inside the rest its press started', async () => {
    const { spawnFloat } = await held();
    expect(player.played).toEqual([]);
    later(3_000);
    act(() => cacheAdded?.('h1'));
    expect(player.played).toEqual(['custom:h1']);
    expect(spawnFloat).toHaveBeenCalledTimes(2);
    expect(spawnFloat).toHaveBeenLastCalledWith(expect.any(String), 'peer-ada', 'note', resolveAccentColor('#3366ff', 'user-ada'), undefined);
  });

  it('replays only once', async () => {
    await held();
    act(() => cacheAdded?.('h1'));
    act(() => cacheAdded?.('h1'));
    expect(player.played).toEqual(['custom:h1']);
  });

  it('is dropped once the sender is muted', async () => {
    await held();
    writeSettings({ soundboardMutedUsers: ['user-ada'] });
    act(() => cacheAdded?.('h1'));
    expect(player.played).toEqual([]);
  });

  it('is dropped once nobody advertises the clip', async () => {
    await held();
    act(() => writePresence((s) => ({ ...s, peers: [peer('peer-ada', 'user-ada', [])] })));
    act(() => cacheAdded?.('h1'));
    expect(player.played).toEqual([]);
  });

  it('is dropped once custom clips are off', async () => {
    const { hook } = await held();
    hook.rerender({ customEnabled: false });
    act(() => cacheAdded?.('h1'));
    expect(player.played).toEqual([]);
  });

  it('is dropped while six voices are sounding', async () => {
    const { deliver } = await held({ peers: [ada, ...fillers] });
    fillVoices(deliver);
    act(() => cacheAdded?.('h1'));
    expect(player.played).not.toContain('custom:h1');
  });

  it('is dropped once its bytes take ten seconds or more', async () => {
    await held();
    later(10_000);
    act(() => cacheAdded?.('h1'));
    expect(player.played).toEqual([]);
  });
});

describe('our own stop', () => {
  it('silences everything, raises a red square off us, sends the stop and rests the button', () => {
    const { stop, sent, spawnFloat, rests } = mount();
    stop();
    expect(stopClips).toHaveBeenCalledTimes(1);
    expect(spawnFloat).toHaveBeenCalledWith(STOP_GLYPH, 'self', 'stop', STOP_COLOR);
    expect(sent).toEqual([{ type: 'soundboard-stop' }]);
    expect(rests.some(([key]) => key === STOP_REST)).toBe(true);
  });

  it('still works while a moderator has muted us', () => {
    const { stop, sent } = mount({ blocked: true });
    stop();
    expect(sent).toEqual([{ type: 'soundboard-stop' }]);
  });

  it("does nothing while the room's soundboard is off, or the soundboard is", () => {
    const { stop, sent, hook } = mount({ blocked: true, roomOff: true });
    // The room being off silences what is sounding by itself; the Stop presses must add nothing.
    vi.mocked(stopClips).mockClear();
    stop();
    expect(stopClips).not.toHaveBeenCalled();
    hook.rerender({ enabled: false });
    // Switching off silences what is sounding by itself; the Stop presses must add nothing.
    vi.mocked(stopClips).mockClear();
    stop();
    expect(sent).toEqual([]);
    expect(stopClips).not.toHaveBeenCalled();
  });
});

describe('cutting off what is sounding', () => {
  const bob = peer('peer-bob', 'user-bob', ['h2']);

  it('switching the soundboard off silences every clip', () => {
    const { hook, press, deliver } = mount();
    press('preset', 'air-horn');
    deliver('peer-ada', 'custom', 'h1');
    hook.rerender({ enabled: false });
    expect(player.sounding()).toEqual([]);
  });

  it('switching custom clips off silences custom clips and leaves presets playing', () => {
    const { hook, press, deliver } = mount();
    press('preset', 'air-horn');
    deliver('peer-ada', 'custom', 'h1');
    hook.rerender({ customEnabled: false });
    expect(player.sounding()).toEqual(['preset:air-horn']);
  });

  it("muting a peer's sounds silences what they pressed, and nobody else's", () => {
    const { press, deliver } = mount({ peers: [ada, bob] });
    press('preset', 'air-horn');
    deliver('peer-ada', 'custom', 'h1');
    deliver('peer-bob', 'custom', 'h2');
    act(() => writeSettings({ soundboardMutedUsers: ['user-ada'] }));
    expect(player.sounding()).toEqual(['preset:air-horn', 'custom:h2']);
  });

  it("a moderator switching the room's soundboard off silences every clip and drops a press still waiting for its bytes", async () => {
    const { hook, press, deliver } = mount({ peers: [peer('peer-ada', 'user-ada', ['h1', 'h2'])] });
    press('preset', 'air-horn');
    deliver('peer-ada', 'custom', 'h1');
    player.missing.add('h2');
    deliver('peer-ada', 'custom', 'h2');
    await settle();

    hook.rerender({ roomOff: true, blocked: true });
    act(() => cacheAdded?.('h2'));
    expect(player.sounding()).toEqual([]);
    expect(player.played).toEqual(['preset:air-horn', 'custom:h1']);
  });

  it('leaving the room silences every clip and drops a press still waiting for its bytes', async () => {
    writeSettings({ spaces: [{ id: 's', name: 'S', rooms: [{ id: 'general', label: 'General', icon: 'i' }] }], activeSpaceId: 's' });
    joinRoom('general');
    const { deliver } = mount({ peers: [peer('peer-ada', 'user-ada', ['h1', 'h2'])] });
    deliver('peer-ada', 'custom', 'h1');
    player.missing.add('h2');
    deliver('peer-ada', 'custom', 'h2');
    await settle();

    act(() => leaveRoom());
    act(() => cacheAdded?.('h2'));
    expect(player.sounding()).toEqual([]);
    expect(player.played).toEqual(['custom:h1']);
    resetCurrentRoom();
  });
});

describe("a peer's stop", () => {
  it('silences everything and raises a red square off the sender', () => {
    const { deliverStop, spawnFloat } = mount();
    deliverStop('peer-ada');
    expect(stopClips).toHaveBeenCalledTimes(1);
    expect(spawnFloat).toHaveBeenCalledWith(STOP_GLYPH, 'peer-ada', 'stop', STOP_COLOR);
  });

  it('is ignored while the soundboard is off', () => {
    const { deliverStop } = mount({ enabled: false });
    vi.mocked(stopClips).mockClear();
    deliverStop('peer-ada');
    expect(stopClips).not.toHaveBeenCalled();
  });

  it('drops a press still waiting for its bytes', async () => {
    const { deliver, deliverStop } = mount();
    player.missing.add('h1');
    deliver('peer-ada', 'custom', 'h1');
    await settle();
    player.missing.delete('h1');
    deliverStop('peer-ada');
    act(() => cacheAdded?.('h1'));
    expect(player.played).toEqual([]);
  });

  it('never holds a press whose play failed after the stop', async () => {
    const { deliver, deliverStop } = mount();
    player.missing.add('h1');
    deliver('peer-ada', 'custom', 'h1');
    deliverStop('peer-ada');
    await settle();
    player.missing.delete('h1');
    act(() => cacheAdded?.('h1'));
    expect(player.played).toEqual([]);
  });
});

describe('the decoded cache', () => {
  it('is dropped when the soundboard turns off', () => {
    const { hook } = mount();
    expect(clearDecodedCache).not.toHaveBeenCalled();
    hook.rerender({ enabled: false });
    expect(clearDecodedCache).toHaveBeenCalledTimes(1);
  });

  it('is dropped when synced sounds are cleared', () => {
    mount();
    act(() => storageCleared?.());
    expect(clearDecodedCache).toHaveBeenCalledTimes(1);
  });
});
