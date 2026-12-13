// @vitest-environment jsdom
// Fixture for scripts/style-snapshot.mjs (`npm run snapshot:styles`): renders real components with
// realistic props and writes their HTML to <repo>/.style-snapshot/surfaces.json for the Edge harness.
// Run by vitest.styles.config.ts only; the normal config never includes *.surfaces.tsx.
import type { ReactElement } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, type RenderResult } from '@testing-library/react';
import { describe, it, vi } from 'vitest';
import type { SpaceRoom, SpaceInfo } from '@chickadee/shared';
import { writeMuted } from './lib/mute';
import { writeDeafened } from './lib/deafen';
import type { SeenPeer } from './lib/peerBoxes';
import type { SpaceUser } from './hooks/useSpacePresence';
import type { TransferCard } from './hooks/useTransferCards';
import type { ChatIdentity, ChatMessage } from './lib/chatTypes';
import type { ChatTarget } from './lib/chatTarget';
import type { WhisperCandidate } from './hooks/useWhisperCandidates';
import type { WhisperThread } from './hooks/useWhispers';
import type { ChatImageState } from './hooks/useChatImageFetch';
import type { Chat } from './hooks/useChat';
// Imported before stubBridge replaces the bridge, so the store subscribes to updates' stub.
import { show as showUpdateCard } from './lib/appUpdate';
import type { BridgeStub } from './lib/bridgeStub';
import type { UpdateSnapshot } from '../../ipc/channels';

// jsdom has no AnimationEvent; React DOM must see one before it loads (see RoomRow.test.tsx).
vi.mock('./lib/localCapture', async () => (await import('./lib/localCaptureFake')).localCaptureFake);

const reached = vi.hoisted(() => ({
  byUser: {} as Record<string, { whisperable: boolean; browsable: boolean; linkable: boolean }>,
}));
vi.mock('./lib/personReach', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/personReach')>()),
  usePersonReach: (userId: string) => reached.byUser[userId] ?? { whisperable: false, browsable: false, linkable: false },
}));

vi.hoisted(() => {
  if (!('AnimationEvent' in globalThis)) Object.assign(globalThis, { AnimationEvent: class extends Event {} });
});

// The update store subscribes at import, before any stubBridge: this answers its one state() ask, so About shows its up-to-date line.
const updates = vi.hoisted(() => {
  const held: { push?: (s: UpdateSnapshot) => void } = {};
  const upToDate: UpdateSnapshot = { status: 'not-available', version: null, releaseNotes: null, error: null };
  Object.assign(window, {
    chickadee: {
      update: {
        onChanged: (l: (s: UpdateSnapshot) => void) => {
          held.push = l;
          return () => {};
        },
        state: () => Promise.resolve(upToDate),
      },
    },
  });
  return { held, upToDate };
});

interface Surface {
  name: string;
  html: string;
  width: number;
  height: number;
}

const surfaces: Surface[] = [];
const skipped: { name: string; reason: string }[] = [];

const resolved = <T,>(value: T) => (): Promise<T> => Promise.resolve(value);

/** Every member callable; a call returns a thenable stub (awaiting it yields a plain stub), so `.then(...)` on any bridge call works. */
const deepStub = (isCallResult = false): unknown =>
  new Proxy(function stub() {}, {
    get: (_t, key) => {
      if (key !== 'then') return deepStub();
      return isCallResult ? (res: (v: unknown) => void, rej: (e: unknown) => void) => Promise.resolve(deepStub()).then(res, rej) : undefined;
    },
    apply: () => deepStub(true),
  });

/** Explicit members win, nested objects included; anything else the renderer reaches is a deep stub. */
const withFallback = (obj: Record<string, unknown>): unknown =>
  new Proxy(obj, {
    get: (target, key) => {
      if (!(key in target)) return deepStub();
      const value = (target as Record<string | symbol, unknown>)[key];
      return value && typeof value === 'object' && !Array.isArray(value) ? withFallback(value as Record<string, unknown>) : value;
    },
  });

const unsubscribe = (): (() => void) => () => {};

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const LIBRARY = {
  clips: [
    { hash: 'a1'.repeat(32), name: 'Airhorn', durationMs: 1800, sizeBytes: 32_000, groupId: 'memes', shared: true, color: '#14a38f' },
    { hash: 'a2'.repeat(32), name: 'Sad trombone', durationMs: 2400, sizeBytes: 41_000, groupId: 'memes', shared: false },
    { hash: 'b3'.repeat(32), name: 'Victory', durationMs: 3100, sizeBytes: 52_000, groupId: 'game', shared: true },
    { hash: 'b4'.repeat(32), name: 'Ping', durationMs: 600, sizeBytes: 9_000, groupId: 'game', shared: true },
  ],
  groups: [
    { id: 'memes', name: 'Memes' },
    { id: 'game', name: 'Game' },
  ],
};

function stubBridge(settings: Record<string, unknown>): typeof window.chickadee {
  return withFallback({
    settings: settings as BridgeStub['settings'],
    // Values the renderer computes with (PrivacyTab joins the hosts at load, Setup reads the clipboard's length): a deep stub throws there.
    iceServers: [],
    updateHost: 'github.com',
    voicePackHost: 'github.com',
    reportHost: '',
    communityListHost: '',
    readClipboard: resolved(''),
    soundboard: {
      listLibrary: resolved(LIBRARY),
      onLibraryChanged: unsubscribe,
      storage: {
        stats: resolved({ ownBytes: 4_200_000, syncedBytes: 9_500_000, syncedCount: 6 }),
        onCleared: unsubscribe,
      },
      cache: { hasMany: async (hashes: string[]) => hashes.map(() => true), onAdded: unsubscribe },
    },
    getScreenSources: resolved([
      { id: 'screen:0:0', name: 'Screen 1', thumbnail: PIXEL, appIcon: null },
      { id: 'window:42:0', name: 'Game Window', thumbnail: PIXEL, appIcon: PIXEL },
    ]),
    chatHistory: { stats: resolved({ bytes: 820_000, rooms: 3 }), clear: resolved(undefined) },
    fileTransfer: { downloadDirectory: resolved('C:\\Users\\alex\\Downloads') },
    chatImages: { storage: { stats: resolved({ bytes: 3_100_000, count: 12 }) } },
    localSignaling: { status: resolved({ running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null }), probe: resolved('internet'), onStatus: unsubscribe, claimServedRecords: async () => [], onServedSnapshots: () => () => {} },
    sharedFolder: {
      status: resolved({
        state: 'ready' as const,
        path: 'C:\\Users\\alex\\Shared',
        scan: { files: 42, bytes: 1_200_000_000, truncated: false, skipped: { hidden: 0, links: 0, system: 0, cloud: 0, invalid: 0 }, scannedAt: 0 },
      }),
      onChanged: unsubscribe,
    },
  } satisfies BridgeStub) as typeof window.chickadee;
}

/** One interaction, flushed on its own so the next step sees the DOM it produced. */
type Step = (r: RenderResult) => void | Promise<void>;

/** Renders `ui`, lets effects settle, and records the container plus every portal beside it. */
async function shot(
  name: string,
  width: number,
  height: number,
  ui: ReactElement,
  after?: Step | Step[],
): Promise<void> {
  try {
    let r!: RenderResult;
    await act(async () => {
      r = render(ui);
    });
    for (const step of [after ?? []].flat()) await act(async () => void (await step(r)));
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
    let html = `<div id="root">${r.container.innerHTML}</div>`;
    for (const el of Array.from(r.baseElement.children)) if (el !== r.container) html += el.outerHTML;
    surfaces.push({ name, html, width, height });
  } catch (e) {
    skipped.push({ name, reason: (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 240) });
  } finally {
    cleanup();
  }
}

describe('style snapshot surfaces', () => {
  it('renders every surface', async () => {
    window.chickadee = stubBridge({ userId: 'u-self', displayName: 'Alex' });
    Element.prototype.scrollIntoView = () => {};
    globalThis.IntersectionObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof IntersectionObserver;
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
    globalThis.MediaStream = class {
      id = 'stream-1';
      getTracks = (): [] => [];
      getAudioTracks = (): [] => [];
      getVideoTracks = (): [] => [];
      addTrack(): void {}
      removeTrack(): void {}
    } as unknown as typeof MediaStream;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { writeSettings } = await import('./lib/settings');
    const { writePresence } = await import('./lib/presence');
    const { joinRoom } = await import('./lib/currentRoom');
    const { localCaptureFake: capture } = await import('./lib/localCaptureFake');

    const general: SpaceRoom = { id: 'general', label: 'General', icon: 'hash' } as SpaceRoom;
    const gaming: SpaceRoom = { id: 'gaming', label: 'Gaming', icon: 'gamepad-2', userLimit: 4 } as SpaceRoom;
    const quiet: SpaceRoom = { id: 'quiet', label: 'Quiet', icon: 'moon' } as SpaceRoom;
    const rooms = [general, gaming, quiet];
    const space: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms, ownerId: 'u-self' } as SpaceInfo;
    const space2: SpaceInfo = { id: 'space-2', name: 'Raid Night', rooms: [general], ownerId: 'u-ada' } as SpaceInfo;

    const peer = (userId: string, displayName: string, over: Partial<SeenPeer> = {}): SeenPeer =>
      ({
        id: `sess-${userId}`,
        userId,
        displayName,
        muted: false,
        speaking: false,
        cameraOn: false,
        screenStreamId: null,
        deafened: false,
        status: 'online',
        customStatus: null,
        avatarDataUrl: null,
        voicePreference: '',
        accentColor: '',
        wantsVideo: true,
        videoSubscriptions: [],
        soundboardClips: [],
        sharedFolder: false,
        whispersOff: false,
        ...over,
      }) as SeenPeer;
    const ada = peer('u-ada', 'Ada', {
      accentColor: '#33ccff',
      speaking: true,
      soundboardClips: [
        { hash: 'a9'.repeat(32), name: 'Ada Clip', durationMs: 1000, sizeBytes: 4000, group: 'g' },
        { hash: 'c9'.repeat(32), name: 'Ada Fresh', durationMs: 1400, sizeBytes: 9000, group: 'g', color: '#9b59ff' },
      ],
    });
    const bob = peer('u-bob', 'Bob', { accentColor: '#ff6700', muted: true, cameraOn: true });
    const cy = peer('u-cy', 'Cy', { accentColor: '#9b59ff', status: 'dnd', customStatus: { emoji: '🎮', text: 'In a match' } });
    const spaceUsers: SpaceUser[] = [
      { id: 'u-self', name: 'Alex', initial: 'A', color: '#e04f1a', status: 'online', where: 'in General', roomId: 'general', statusEmoji: '', statusText: '', statusGame: false, statusOther: '' },
      { id: 'u-ada', name: 'Ada', initial: 'A', color: '#33ccff', status: 'online', where: 'in General', roomId: 'general', statusEmoji: '', statusText: '', statusGame: false, statusOther: '' },
      { id: 'u-bob', name: 'Bob', initial: 'B', color: '#ff6700', status: 'away', where: 'in Gaming', roomId: 'gaming', statusEmoji: '', statusText: '', statusGame: false, statusOther: '' },
      { id: 'u-cy', name: 'Cy', initial: 'C', color: '#9b59ff', status: 'dnd', where: '', statusEmoji: '🎮', statusText: 'In a match', statusGame: false, statusOther: '' },
      { id: 'u-dee', name: 'Dee', initial: 'D', color: '#2ecc71', status: 'offline', where: '', statusEmoji: '', statusText: '', statusGame: false, statusOther: '' },
    ];

    writeSettings({
      displayName: 'Alex',
      status: 'online',
      accentColor: '#e04f1a',
      spaces: [space, space2],
      activeSpaceId: 'space-1',
      compactMode: false,
      midiEnabled: true,
      reactionsEnabled: true,
      reactionsButtonEnabled: true,
    });
    writePresence((s) => ({
      ...s,
      status: 'connected',
      peers: [ada, bob],
      spacePresence: [
        { peer: ada, roomId: 'general' },
        { peer: bob, roomId: 'gaming' },
        { peer: cy, roomId: null },
      ],
    }));
    joinRoom('general');

    const noop = (): void => {};
    const { Logo } = await import('./components/Logo');
    await shot('logo', 200, 200, <Logo size={96} staticLogo />);

    const { TitleBar } = await import('./components/TitleBar');
    const { publishLiveChat } = await import('./lib/liveChat');
    publishLiveChat({ unread: 3 } as Chat);
    await shot('title-bar', 1280, 40, <TitleBar compact={false} onToggleCompact={noop} />);
    publishLiveChat(null);

    const { Sidebar } = await import('./components/Sidebar');
    reached.byUser = {
      'u-ada': { whisperable: true, browsable: true, linkable: false },
      'u-bob': { whisperable: true, browsable: false, linkable: false },
    };
    const sidebarProps = {
      rooms,
      users: spaceUsers,
      arrivedUserIds: new Set(['u-ada']),
      onSendFile: noop,
      onWhisper: noop,
    };
    await shot('sidebar', 280, 800, <Sidebar {...sidebarProps} />);
    writeSettings({ activeSpaceId: null });
    await shot('sidebar-home', 280, 800, <Sidebar {...sidebarProps} />);
    writeSettings({ activeSpaceId: 'space-1' });

    const { ControlBar } = await import('./components/ControlBar');
    await shot('control-bar', 1280, 64, <ControlBar online onReact={noop} onLeave={noop} fillScreen={false} />);
    writeSettings({ spaces: [{ ...space, rooms: [{ ...general, featuresOff: ['reactions'] }, gaming, quiet] }, space2] });
    writeMuted(true);
    await shot('control-bar-muted', 1280, 64, <ControlBar online onReact={noop} onLeave={noop} fillScreen={false} />);
    writeMuted(false);
    writeSettings({ spaces: [space, space2] });

    const { ParticipantTile } = await import('./components/ParticipantTile');
    const stream = new MediaStream();
    await shot(
      'participant-tiles',
      960,
      300,
      <div style={{ display: 'flex', gap: 8, height: 240 }}>
        <ParticipantTile displayName="Alex" isSelf muted={false} cameraOn={false} cameraStream={null} color="#e04f1a" />
        <ParticipantTile displayName="Ada" isSelf={false} muted={false} cameraOn={false} cameraStream={null} color="#33ccff" speaking peerId="sess-u-ada" userId="u-ada" role="owner" watchable volume={1} peerVolume={1} />
        <ParticipantTile displayName="Bob" isSelf={false} muted cameraOn cameraStream={stream} color="#ff6700" peerId="sess-u-bob" userId="u-bob" subscribed volume={1} peerVolume={0.4} deafened statusEmoji="🎮" statusText="In a match" />
        <ParticipantTile displayName="Cy" isSelf={false} muted={false} cameraOn={false} cameraStream={null} color="#9b59ff" link="reconnecting" peerId="sess-u-cy" userId="u-cy" role="moderator" onStage="screen" />
      </div>,
    );

    const { SettingsModal } = await import('./components/SettingsModal');
    const tabs = ['profile', 'audio', 'video', 'sfx', 'soundboard', 'chat', 'reactions', 'files', 'notifications', 'keybindings', 'ui', 'connection', 'app'] as const;
    for (const tab of tabs) {
      await shot(`settings-${tab}`, 1280, 800, <SettingsModal onClearChatHistory={noop} onClose={noop} initialTab={tab} />);
    }

    const nth = (r: RenderResult, selector: string, i: number): Element => r.baseElement.querySelectorAll(selector)[i]!;
    const click = (r: RenderResult, selector: string, i = 0): void => void fireEvent.click(nth(r, selector, i));
    const clickText = (r: RenderResult, text: string): void => {
      const el = Array.from(r.baseElement.querySelectorAll('button,[role=tab]')).find((b) => b.textContent?.trim() === text);
      if (!el) throw new Error(`no button "${text}"`);
      fireEvent.click(el);
    };

    // Control bar menus: the chevrons open the BarMenu family (audio-menu, seg-btn).
    for (const [i, menu] of ['input', 'output', 'input-mode', 'video'].entries()) {
      await shot(`control-bar-menu-${menu}`, 1280, 800, <ControlBar online onReact={noop} onLeave={noop} fillScreen={false} />, (r) => click(r, '.ctrl-btn--chevron', i));
    }
    await shot('control-bar-menu-reaction', 1280, 800, <ControlBar online onReact={noop} onLeave={noop} fillScreen={false} />, (r) => click(r, 'button[aria-label="React"]'));

    // Chat
    const { ChatPanel } = await import('./components/ChatPanel');
    const AT = Date.now() - 3_600_000;
    const messages: ChatMessage[] = [
      { id: 'm1', userId: 'u-ada', senderName: 'Ada', text: 'anyone up for a match?', at: AT, self: false },
      { id: 'm2', userId: 'u-self', senderName: 'Alex', text: 'give me five minutes', at: AT + 60_000, self: true, replyTo: 'm1' },
      { id: 'm3', userId: 'u-bob', senderName: 'Bob', text: 'check https://example.com/map and @Alex', at: AT + 120_000, self: false },
      { id: 'm4', userId: 'u-ada', senderName: 'Ada', text: 'ok', at: AT + 180_000, self: false },
    ] as ChatMessage[];
    const identities = new Map<string, ChatIdentity>([
      ['u-ada', { name: 'Ada', color: '#33ccff', avatarUrl: null, role: 'owner' }],
      ['u-self', { name: 'Alex', color: '#e04f1a', avatarUrl: null, role: null }],
      ['u-bob', { name: 'Bob', color: '#ff6700', avatarUrl: null, role: 'moderator' }],
    ]);
    const candidates = [
      { userId: 'u-ada', name: 'Ada', color: '#33ccff', inRoom: true, reachable: true },
      { userId: 'u-bob', name: 'Bob', color: '#ff6700', inRoom: false, reachable: false, reason: 'Offline' },
    ] as WhisperCandidate[];
    const target = {
      draftKey: 'snapshot',
      send: noop,
      clearLog: noop,
      memberNames: ['Ada', 'Bob'],
      whisper: {
        to: [],
        setTo: noop,
        candidates,
        roomOnly: false,
        lastThreadMembers: [],
      },
    } as unknown as ChatTarget;
    const chat = (over: Partial<React.ComponentProps<typeof ChatPanel>> = {}): ReactElement => (
      <ChatPanel
        messages={messages}
        target={target}
        composer={{ kind: 'open' }}
        onDeleteLocal={noop}
        imageStateFor={() => 'ready'}
        onLoadImage={noop}
        identities={identities}
        selfName="Alex"
        roomId="general"
        ownerUserId="u-ada"
        {...over}
      />
    );
    await shot('chat-panel', 420, 800, chat());
    await shot('chat-panel-off', 420, 800, chat({ composer: { kind: 'off', placeholder: 'Chat is off in this room' } }));
    await shot('chat-panel-needs-key', 420, 800, chat({ composer: { kind: 'needs-key' } }));

    // Soundboard
    const { SoundboardPanel } = await import('./components/SoundboardPanel');
    const soundboardProps = {
      selfAccent: '#e04f1a',
      soundboard: {
        triggerClip: noop,
        stopAll: noop,
        subscribeRests: () => noop,
        block: null,
        availability: { of: (hash: string) => (hash.startsWith('a') ? 'ready' : 'unavailable'), subscribe: () => noop, version: () => 0 },
      },
    } as unknown as React.ComponentProps<typeof SoundboardPanel>;
    await shot('soundboard-panel', 420, 800, <SoundboardPanel {...soundboardProps} />);
    await shot('soundboard-panel-search', 420, 800, <SoundboardPanel {...soundboardProps} />, (r) => click(r, '[aria-label="Search and settings"]'));
    const { SoundboardBar } = await import('./components/soundboard/SoundboardBar');
    await shot('soundboard-bar', 420, 80, <SoundboardBar onStop={noop} stopRefusal={null} />);
    await shot('soundboard-bar-refused', 420, 80, <SoundboardBar onStop={noop} stopRefusal="The room has the soundboard off" />);

    // Sidebar pieces and menus
    const { FriendRow } = await import('./components/sidebar/FriendRow');
    reached.byUser = Object.fromEntries(
      spaceUsers.map((u) => [u.id, { whisperable: true, browsable: u.id === 'u-ada', linkable: u.status !== 'offline' }]),
    );
    await shot('friend-rows', 280, 320, <div>{spaceUsers.map((u) => <FriendRow key={u.id} user={u} arrived={u.id === 'u-ada'} onSendFile={noop} onWhisper={noop} onDropFiles={noop} />)}</div>);
    const { SpaceHome } = await import('./components/sidebar/SpaceHome');
    await shot('space-home', 280, 600, <SpaceHome />);
    writeSettings({ spaces: [] });
    await shot('space-home-empty', 280, 600, <SpaceHome />);
    writeSettings({ spaces: [space, space2] });
    const { SpaceManagePanel } = await import('./components/sidebar/SpaceManagePanel');
    await shot('space-manage-panel', 280, 600, <SpaceManagePanel open activeSpace={space} otherSpaces={[space2]} onClose={noop} onCopyCode={async () => true} />);
    await shot('space-manage-panel-guest', 280, 600, <SpaceManagePanel open activeSpace={space2} otherSpaces={[space]} onClose={noop} onCopyCode={async () => true} />);
    const { SpaceContextMenu } = await import('./components/sidebar/SpaceContextMenu');
    await shot('space-context-menu', 600, 400, <SpaceContextMenu menu={{ space, x: 40, y: 40 }} onClose={noop} />);
    const { RoomContextMenu } = await import('./components/sidebar/RoomContextMenu');
    await shot('room-context-menu', 600, 400, <RoomContextMenu menu={{ room: gaming, x: 40, y: 40 }} onClose={noop} />);
    const { SelfStatusMenu } = await import('./components/sidebar/SelfStatusMenu');
    await shot('self-status-menu', 600, 500, <SelfStatusMenu anchorRect={new DOMRect(20, 400, 200, 40)} onClose={noop} />);
    const { UserContextMenu } = await import('./components/UserContextMenu');
    reached.byUser = { 'u-ada': { whisperable: false, browsable: true, linkable: true } };
    await shot('user-context-menu', 600, 600, <UserContextMenu menu={{ userId: 'u-ada', name: 'Ada', x: 40, y: 40 }} onWhisper={noop} onSendFile={noop} onClose={noop} />);
    const { PanelContextMenu } = await import('./components/PanelContextMenu');
    await shot('panel-context-menu', 600, 400, <PanelContextMenu panel="chat" x={40} y={40} onClose={noop} />);
    const { TextInputContextMenu } = await import('./components/TextInputContextMenu');
    await shot('text-input-context-menu', 400, 300, <TextInputContextMenu menu={{ x: 20, y: 20, canCut: true, canCopy: true, canPaste: false, misspelled: 'helo', suggestions: ['hello', 'help', 'hell'] }} onAction={noop} onClose={noop} />);
    const { EmojiPickerPopover } = await import('./components/EmojiPickerPopover');
    await shot('emoji-picker', 800, 600, <EmojiPickerPopover onSelectEmoji={noop} onClose={noop} anchorRect={new DOMRect(300, 500, 40, 40)} selectedEmojis={['👍']} />);
    const { ReactionPopover } = await import('./components/ReactionPopover');
    await shot('reaction-popover', 800, 600, <ReactionPopover onReact={noop} onClose={noop} anchorRect={new DOMRect(300, 500, 40, 40)} />);

    // Floating cards
    const { TransferTray } = await import('./components/TransferTray');
    const card = (id: string, over: Partial<TransferCard>): TransferCard => ({ id, direction: 'send', peerName: 'Ada', fileName: 'clip.mp4', size: 48_000_000, bytesDone: 0, rateBps: 0, status: 'transferring', ...over });
    const trayCards = [
      card('t1', { bytesDone: 18_000_000, rateBps: 6_000_000 }),
      card('t2', { direction: 'receive', fileName: 'photos', fileCount: 5, fileIndex: 2, bytesDone: 9_000_000, rateBps: 2_000_000 }),
      card('t3', { direction: 'receive', status: 'done', canReveal: true, bytesDone: 48_000_000 }),
      card('t4', { status: 'error', error: 'Connection lost', canRetry: true }),
      card('t5', { status: 'awaiting-accept' }),
    ];
    await shot('transfer-tray', 420, 700, <TransferTray cards={{ subscribe: () => () => {}, read: () => trayCards }} onCancel={noop} onDismiss={noop} onShowInFolder={noop} onRetry={noop} />);
    const { UpdateCard } = await import('./components/UpdateCard');
    await act(async () => updates.held.push!({ status: 'downloaded', version: '0.8.0', releaseNotes: '## [0.8.0]\n\n- New soundboard bar\n- Faster joins', error: null }));
    // A call earlier in this run holds the card back; summoning shows it regardless.
    act(showUpdateCard);
    await shot('update-card-downloaded', 420, 300, <UpdateCard />);
    await act(async () => updates.held.push!(updates.upToDate));
    const { Toasts } = await import('./components/Toasts');
    const { showToast } = await import('./lib/toasts');
    showToast('Copied invite code');
    showToast('Ada joined General');
    await shot('toasts', 420, 300, <Toasts onReconnect={noop} />);

    // Modals
    const { Modal } = await import('./components/Modal');
    await shot('modal', 1280, 800, <Modal title="Example" onClose={noop}><p>Body copy</p><button className="btn">Action</button></Modal>);
    const { RoomModal } = await import('./components/RoomModal');
    await shot('room-modal', 1280, 800, <RoomModal onClose={noop} />);
    const { AboutModal } = await import('./components/AboutModal');
    for (const tab of ['about', 'help', 'privacy', 'legal']) {
      await shot(`about-modal-${tab}`, 1280, 800, <AboutModal onClose={noop} initialTab={tab as never} />);
    }
    const { SpaceSetupModal } = await import('./components/SpaceSetupModal');
    await shot('space-setup-create', 1280, 800, <SpaceSetupModal initialAction="create" onClose={noop} />);
    await shot('space-setup-join', 1280, 800, <SpaceSetupModal needsName initialAction="join" onClose={noop} />);
    const { RoomSettingsModal } = await import('./components/RoomSettingsModal');
    await shot('room-settings-general', 1280, 800, <RoomSettingsModal room={gaming} onClearChat={noop} onClose={noop} />);
    await shot('room-settings-moderation', 1280, 800, <RoomSettingsModal room={gaming} onClearChat={noop} onClose={noop} />, (r) => clickText(r, 'Moderation'));
    const { SpaceSettingsModal } = await import('./components/SpaceSettingsModal');
    for (const tab of ['General', 'Connection', 'Moderation']) {
      await shot(`space-settings-${tab.toLowerCase()}`, 1280, 800, <SpaceSettingsModal spaceId="space-1" onClose={noop} />, tab === 'General' ? undefined : (r) => clickText(r, tab));
    }
    const { ScreenSharePicker } = await import('./components/ScreenSharePicker');
    await shot('screen-share-picker', 1280, 800, <ScreenSharePicker onPick={noop} onClose={noop} />);
    const { IncomingOfferPrompt } = await import('./components/IncomingOfferPrompt');
    await shot('incoming-offer', 1280, 800, <IncomingOfferPrompt offer={{ id: 'o1', fromName: 'Ada', fromUserId: 'u-ada', fileName: 'clip.mp4', size: 48_000_000 } as never} accept={noop as never} decline={noop} />);
    const { AvatarCropModal } = await import('./components/AvatarCropModal');
    await shot('avatar-crop-modal', 1280, 800, <AvatarCropModal onSave={noop} onCancel={noop} />);

    // Small controls
    const { ColorPicker } = await import('./components/ColorPicker');
    await shot('color-picker', 400, 200, <ColorPicker value="#e04f1a" onPick={noop} label="accent color" onReset={noop} />);
    const { CustomSelect } = await import('./components/CustomSelect');
    await shot('custom-select', 400, 300, <CustomSelect value="b" onChange={noop} options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]} />, (r) => click(r, 'button'));
    const { CustomStatusEditor } = await import('./components/CustomStatusEditor');
    await shot('custom-status-editor', 400, 300, <CustomStatusEditor />);

    // Settings in motion: a bound key, a key being captured, search results, the soundboard positions.
    writeSettings({ pushToTalkKey: 'F7', muteKey: 'F8', deafenKey: 'F9', chatPanelKey: 'F8', cameraKey: 'Ctrl+Shift+V', soundboardStopKey: 'F10' });
    await shot('settings-keybindings-bound', 1280, 800, <SettingsModal onClearChatHistory={noop} onClose={noop} initialTab="keybindings" />);
    await shot('settings-keybindings-capturing', 1280, 800, <SettingsModal onClearChatHistory={noop} onClose={noop} initialTab="keybindings" />, (r) => click(r, '.rebind', 0));
    const searchSettings = (query: string) => (r: RenderResult): void => {
      const input = r.baseElement.querySelector<HTMLInputElement>('[aria-label="Search settings"]')!;
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: query } });
    };
    await shot('settings-search-results', 1280, 800, <SettingsModal onClearChatHistory={noop} onClose={noop} initialTab="ui" />, searchSettings('mic'));
    await shot('settings-search-empty', 1280, 800, <SettingsModal onClearChatHistory={noop} onClose={noop} initialTab="ui" />, searchSettings('zzzzzz'));
    await shot('settings-soundboard-positions', 1280, 800, <SettingsModal onClearChatHistory={noop} onClose={noop} initialTab="ui" />, (r) => {
      searchSettings('f1')(r);
      const hit = Array.from(r.baseElement.querySelectorAll('button')).find((b) => b.textContent?.includes('Trigger positions'));
      if (hit) fireEvent.click(hit);
    });
    await shot('settings-video-custom', 1280, 800, <SettingsModal onClearChatHistory={noop} onClose={noop} initialTab="video" />, (r) => {
      const hit = Array.from(r.baseElement.querySelectorAll('button')).find((b) => b.getAttribute('aria-expanded') === 'false' && b.textContent?.includes('Custom'));
      if (hit) fireEvent.click(hit);
    });

    // Chat in more states
    const { writeDraft } = await import('./lib/chatDrafts');
    const hashOf = (c: string): string => c.repeat(64);
    const img = (c: string): ChatMessage => ({ id: `img-${c}`, userId: 'u-ada', senderName: 'Ada', text: '', at: AT + 240_000, self: false, image: { hash: hashOf(c), mime: 'image/webp', width: 1600, height: 900, sizeBytes: 90_000 } }) as ChatMessage;
    const imageStates: Record<string, ChatImageState> = { [hashOf('a')]: 'ready', [hashOf('b')]: 'manual', [hashOf('c')]: 'unavailable', [hashOf('d')]: 'loading', [hashOf('e')]: 'hidden' };
    await shot('chat-panel-images', 420, 900, chat({ messages: [...messages, img('a'), img('b'), img('c'), img('d'), img('e')], imageStateFor: (h) => imageStates[h] ?? 'ready' }));
    await shot('chat-panel-empty', 420, 600, chat({ messages: [] }));
    await shot('chat-panel-tabs', 420, 800, chat({ tabs: [{ value: 'room', label: 'Room', unread: true }, { value: 'space', label: 'Space', unread: false }, { value: 'whispers', label: 'Whispers', unread: false, count: 2 }], channel: 'room', onChannel: noop }));
    await shot('chat-panel-search', 420, 800, chat(), (r) => click(r, '[aria-label="Search and settings"]'));
    await shot('chat-panel-plus-menu', 420, 800, chat(), (r) => click(r, '[aria-label="More"]'));
    await shot('chat-panel-emoji', 420, 800, chat(), (r) => click(r, '[aria-label="Choose emoji"]'));
    await shot('chat-panel-message-menu', 420, 800, chat(), (r) => void fireEvent.contextMenu(nth(r, '[data-chat-msg]', 2)));
    writeDraft('snapshot', { replyToId: 'm1', text: 'hello @A' });
    await shot('chat-panel-reply-draft', 420, 800, chat());
    writeDraft('snapshot', { replyToId: null, text: '/' });
    await shot('chat-panel-command-picker', 420, 800, chat());
    writeDraft('snapshot', { replyToId: null, text: '' });

    const { WhispersHome } = await import('./components/chat/WhispersHome');
    const whisperThread = (members: string[], unread: number): WhisperThread => ({
      key: [...members, 'u-self'].sort().join('+'),
      members,
      messages: [{ id: `w-${members.join('')}`, userId: members[0]!, senderName: 'Ada', text: 'psst, over here', at: AT, self: false } as ChatMessage],
      unread,
    }) as WhisperThread;
    const whisperHome = (threads: WhisperThread[]): ReactElement => (
      <WhispersHome whispers={{ threads, deleteThread: noop, closeThread: noop } as never} openThread={noop} spaceId="space-1" selfUserId="u-self" identities={identities} candidates={candidates} query="" />
    );
    await shot('whispers-empty', 420, 600, whisperHome([]));
    await shot('whispers-list', 420, 600, whisperHome([whisperThread(['u-ada'], 2), whisperThread(['u-ada', 'u-bob'], 0)]));
    await shot('whispers-picker', 420, 600, whisperHome([whisperThread(['u-ada'], 0)]), (r) => clickText(r, 'New whisper'));
    await shot('whispers-picker-selected', 420, 600, whisperHome([]), [(r) => clickText(r, 'New whisper'), (r) => click(r, '.whisper-tile', 0)]);
    await shot('whispers-thread-menu', 420, 600, whisperHome([whisperThread(['u-ada'], 0)]), (r) => void fireEvent.contextMenu(nth(r, '.whisper-row', 0)));

    const { ImageLightbox } = await import('./components/chat/ImageLightbox');
    await shot('image-lightbox', 1280, 800, <ImageLightbox hash={hashOf('a')} mime="image/webp" onCopy={noop} onSave={noop} onClose={noop} />);
    const { MessageContextMenu } = await import('./components/chat/MessageContextMenu');
    await shot('message-context-menu', 600, 400, <MessageContextMenu menu={{ msg: img('a'), x: 40, y: 40, linkHref: 'https://example.com' }} imageReady canRevise={false} onCopy={noop} onCopyLink={noop} onReply={noop} onDelete={noop} onEdit={noop} onRemove={noop} onCopyImage={noop} onSaveImage={noop} onClose={noop} />);

    // Soundboard in more states
    writeSettings({ soundboardKeybindDisplay: 'label', soundboardMutedUsers: ['u-ada'], soundboardShowPeerColors: true, soundboardShowPeerIcons: true });
    await shot('soundboard-panel-muted-peer', 420, 800, <SoundboardPanel {...soundboardProps} />);
    writeSettings({ soundboardKeybindDisplay: 'off', soundboardMutedUsers: [] });
    await shot('soundboard-panel-room-off', 420, 800, <SoundboardPanel {...({ ...soundboardProps, soundboard: { ...soundboardProps.soundboard, block: 'room-off' } } as typeof soundboardProps)} />);
    await shot('soundboard-panel-section-collapsed', 420, 800, <SoundboardPanel {...soundboardProps} />, (r) => click(r, '.soundboard-panel__section-head, [class*="section-head"]'));

    // Toasts
    writePresence((st) => ({ ...st, status: 'error', error: 'Could not reach the signaling server' }));
    await shot('toasts-connection-error', 420, 300, <Toasts onReconnect={noop} />);
    writePresence((st) => ({ ...st, status: 'reconnecting', error: '' }));
    await shot('toasts-reconnecting', 420, 300, <Toasts onReconnect={noop} />);
    writePresence((st) => ({ ...st, status: 'connected', error: '' }));

    // Live capture: control bar, sidebar strip, tiles
    capture.set({ camera: new MediaStream(), screen: new MediaStream() });
    await shot('control-bar-live', 1280, 64, <ControlBar online onReact={noop} onLeave={noop} fillScreen={false} />);
    const { SidebarLive } = await import('./components/sidebar/SidebarLive');
    await shot('sidebar-live', 280, 200, <SidebarLive />);
    const { SelfTile } = await import('./components/SelfTile');
    writeMuted(true);
    await shot('self-tile-live', 400, 300, <div style={{ height: 240, display: 'flex' }}><SelfTile windowVisible /></div>);
    capture.reset();
    writeMuted(false);
    writeDeafened(true);
    await shot('self-tile', 400, 300, <div style={{ height: 240, display: 'flex' }}><SelfTile windowVisible /></div>);
    writeDeafened(false);

    // Room layout: gallery and theater
    const { RoomLayout } = await import('./components/RoomLayout');
    const { Stage } = await import('./components/Stage');
    const tiles = (
      <>
        {['Alex', 'Ada', 'Bob', 'Cy'].map((n, i) => (
          <li key={n}>
            <ParticipantTile displayName={n} isSelf={i === 0} muted={i === 2} cameraOn={i === 2} cameraStream={i === 2 ? new MediaStream() : null} color={['#e04f1a', '#33ccff', '#ff6700', '#9b59ff'][i]!} speaking={i === 1} peerId={`sess-${i}`} userId={`u-${i}`} />
          </li>
        ))}
      </>
    );
    await shot('room-layout-gallery', 1100, 700, <RoomLayout stage={null} count={4} tiles={tiles} toasts={null} />);
    const { AloneTile } = await import('./components/AloneTile');
    const aloneTiles = (
      <>
        <li>
          <ParticipantTile displayName="Alex" isSelf muted={false} cameraOn={false} cameraStream={null} color="#e04f1a" speaking={false} peerId="sess-0" userId="u-0" />
        </li>
        <AloneTile space={space} userId="u-self" rooms={rooms} users={spaceUsers.slice(1)} />
      </>
    );
    await shot('room-layout-alone', 1100, 700, <RoomLayout stage={null} count={2} tiles={aloneTiles} toasts={null} />);
    const holder = { self: false, peerId: 'sess-u-ada', userId: 'u-ada', name: 'Ada', avatarUrl: null, color: '#33ccff' };
    const stageOf = (show: 'watch' | 'waiting' | 'stream'): ReactElement => (
      <Stage view={{ self: false, peerId: 'sess-u-ada', userId: 'u-ada', kind: 'screen', show }} stream={show === 'stream' ? new MediaStream() : null} holder={holder} fillScreen={false} onToggleFillScreen={noop} windowVisible watcherNames={['Bob']} />
    );
    for (const show of ['watch', 'waiting', 'stream'] as const) {
      await shot(`room-layout-theater-${show}`, 1100, 700, <RoomLayout stage={stageOf(show)} count={4} tiles={tiles} toasts={null} />);
    }

    // Sidebar variants
    const { toggleSidebarRail } = await import('./lib/panelLayout');
    writeSettings({ compactMode: true });
    await shot('sidebar-compact', 280, 800, <Sidebar {...sidebarProps} />);
    writeSettings({ compactMode: false });
    toggleSidebarRail();
    await shot('sidebar-rail', 72, 800, <Sidebar {...sidebarProps} />);
    toggleSidebarRail();
    const bannered = { ...space, bannerDataUrl: PIXEL } as SpaceInfo;
    writeSettings({ spaces: [bannered, space2] });
    await shot('sidebar-banner-open', 280, 800, <Sidebar {...sidebarProps} />, (r) => click(r, '.sidebar__space-header'));
    writeSettings({ spaces: [space, space2] });

    // Dialogs and boundaries
    await shot('incoming-offer-batch', 1280, 800, <IncomingOfferPrompt offer={{ transferId: 'o2', fromPeerId: 'sess-u-ada', fromUserId: 'u-ada', fromName: 'Ada', name: 'a.png', size: 9_000_000, files: [{ name: 'a.png', size: 4_000_000 }, { name: 'b.png', size: 3_000_000 }, { name: 'notes.txt', size: 2_000_000 }] }} accept={noop as never} decline={noop} />);
    const { ErrorBoundary } = await import('./components/ErrorBoundary');
    const Boom = (): never => {
      throw new Error('Something broke');
    };
    await shot('error-boundary', 800, 400, <ErrorBoundary><Boom /></ErrorBoundary>);
    const { SharedFolderBrowser } = await import('./components/SharedFolderBrowser');
    const catalog = { rev: 'r1', truncated: false, files: [
      { path: 'maps/arena.bsp', name: 'arena.bsp', size: 48_000_000, mtime: AT },
      { path: 'maps/notes.txt', name: 'notes.txt', size: 1200, mtime: AT },
      { path: 'readme.md', name: 'readme.md', size: 3400, mtime: AT },
    ] };
    await shot('shared-folder-browser', 1280, 800, <SharedFolderBrowser title="Ada's shared folder" load={async () => ({ catalog })} onDownload={noop} poll={false} onClose={noop} />);

    // Buttons and dialogs that only appear in one state
    await shot('settings-keybindings-midi-armed', 1280, 800, <SettingsModal onClearChatHistory={noop} onClose={noop} initialTab="keybindings" />, (r) => click(r, '.midi-btn', 0));
    const { DeleteSpaceDialog } = await import('./components/spaceSettings/DeleteSpaceDialog');
    await shot('delete-space-dialog', 1280, 800, <DeleteSpaceDialog spaceName="Lounge" onDelete={noop} onClose={noop} />);
    const { SoundboardAppearancePicker } = await import('./components/settings/SoundboardAppearancePicker');
    await shot('soundboard-appearance-picker', 1280, 800, <SoundboardAppearancePicker heading="Appearance for Airhorn" icon={{ current: null, onPick: noop }} color={{ current: '#14a38f', onPick: noop }} onShowPositions={noop} onClose={noop} />);
    const { SoundboardTrimEditor } = await import('./components/settings/SoundboardTrimEditor');
    await shot('soundboard-trim-editor', 1280, 800, <SoundboardTrimEditor clip={LIBRARY.clips[0]!} onClose={noop} />);
    const { togglePanel } = await import('./lib/panelLayout');
    togglePanel('chat');
    await shot('title-bar-chat-open', 1280, 40, <TitleBar compact={false} onToggleCompact={noop} />);
    togglePanel('chat');

    const out = path.resolve(__dirname, '../../../../../.style-snapshot');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'surfaces.json'), JSON.stringify(surfaces));
    fs.writeFileSync(path.join(out, 'surfaces.skipped.json'), JSON.stringify(skipped, null, 2));
    console.log(`surfaces: ${surfaces.length} rendered, ${skipped.length} skipped`);
  });
});
