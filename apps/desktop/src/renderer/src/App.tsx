import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
} from 'react';
import { Bug, CircleAlert, Layers, PanelTop, PanelBottom, Columns2, Monitor, SquareArrowDownLeft, Video } from 'lucide-react';
import { useAutoAway } from './hooks/useAutoAway';
import { useCurrentRoom } from './hooks/useCurrentRoom';
import { leaveRoom } from './lib/currentRoom';
import {
  readLocalCapture,
  startScreenShare,
  stopScreenShare,
  toggleCamera,
  useLocalCapture,
} from './lib/localCapture';
import { useSignaling } from './hooks/useSignaling';
import { usePeerMesh } from './hooks/usePeerMesh';
import { useStageHolder, useStageView } from './hooks/useStage';
import { ChatEngine } from './hooks/useChat';
import { readLiveChat } from './lib/liveChat';
import { Toasts } from './components/Toasts';
import { FloatLayer } from './components/FloatLayer';
import { useSpacePresence } from './hooks/useSpacePresence';
import { useCustomStatus } from './hooks/useCustomStatus';
import { useSetting } from './hooks/useSetting';
import type { KeybindSettingKey } from './lib/keybindConflicts';
import { useSpaces } from './hooks/useSpaces';
import { useSpaceSync } from './hooks/useSpaceSync';
import { useRelock } from './hooks/useRelock';
import { usePanelLayout } from './hooks/usePanelLayout';
import { useProfileSync, useSelfColor } from './hooks/useProfileSync';
import { useKeybinds, type KeybindAction } from './hooks/useKeybinds';
import { useVoiceGate } from './hooks/useVoiceGate';
import { SfxEvents } from './hooks/useSfxEvents';
import { usePresenceEvents } from './hooks/usePresenceEvents';
import { useCantConnect, usePresence } from './hooks/usePresence';
import { sameMembers, samePresenceList, selectMembers } from './lib/presence';
import { useRemoteMedia } from './lib/remoteMedia';
import { hiddenTileIds } from './lib/roomTiles';
import { loadCustomSfx } from './lib/customSfx';
import { useTraySync } from './hooks/useTraySync';
import { useInviteLinks } from './hooks/useInviteLinks';
import { useStageSlotSync } from './hooks/useStageSlotSync';
import { RoomLayout } from './components/RoomLayout';
import { AloneTile } from './components/AloneTile';
import { useFileTransfers } from './hooks/useFileTransfers';
import { useAppUpdate } from './hooks/useAppUpdate';
import { useSoundboard } from './hooks/useSoundboard';
import { useWindowFocus } from './hooks/useWindowFocus';
import { useFillScreen } from './hooks/useFillScreen';
import { useVideoOptIn } from './hooks/useVideoSubscriptions';
import { isTextEntryTarget } from './lib/textEntry';
import { isPanelAvailable, isPanelShown, showPanel, startPanelLayout, togglePanel } from './lib/panelLayout';
import { readSetting, store, writeSetting } from './lib/settings';
import { useMidiTriggers } from './hooks/useMidiTriggers';
import { Sidebar } from './components/Sidebar';
import { SidebarLive } from './components/sidebar/SidebarLive';
import { TitleBar } from './components/TitleBar';
import { ControlBar } from './components/ControlBar';
import { SelfTile } from './components/SelfTile';
import { PeerTile } from './components/PeerTile';
import { InviteCodeField } from './components/InviteCodeField';
import { useLacksSpaceKey } from './lib/spaceKey';
import { Stage } from './components/Stage';
import { StageWindow } from './components/StageWindow';
import { popOutStage, readStageWindow, returnStage, stageWindowControl, useStageWindow } from './lib/stageWindow';
import { LiveChatPanelHost } from './components/ChatPanelHost';
import { SoundboardPanel } from './components/SoundboardPanel';
import { BentoSlotView } from './components/BentoSlotView';
import { useBentoDrag } from './hooks/useBentoDrag';
import type { BentoDropAction } from './lib/bentoLayout';
import type { PanelId } from './lib/sidePanels';
import { threadKey } from './lib/whisper';
import { TransferTray } from './components/TransferTray';
import { UpdateCard } from './components/UpdateCard';
import { UserMenuHost } from './components/UserContextMenu';
import { toggleWatch } from './lib/videoSubscriptions';
import { Logo } from './components/Logo';
import { StageTakeoverPrompt } from './components/StageTakeoverPrompt';
import { FolderBrowserHost } from './components/FolderBrowserHost';
import { IncomingOfferPrompt } from './components/IncomingOfferPrompt';
import { OnboardingExit } from './components/OnboardingExit';
import { playCue } from './lib/sfx';
import { toggleLocalSoundboardMute } from './lib/soundboardPlayer';
import { toggleReadAloud } from './lib/tts';
import { overlayOpen } from './lib/overlays';
import { showToast } from './lib/toasts';
import { closeModal, openModal, readOpenModal, useOpenModal } from './lib/modals';
import { AddSpaceButton } from './components/sidebar/AddSpaceButton';
import { ErrorBoundary, PanelCrash, WindowBoundary } from './components/ErrorBoundary';

// Heavy, conditionally-mounted modals are code-split so their JS isn't parsed at
// cold start: each chunk loads the first time the modal opens. Named exports are
// adapted to the default-export shape React.lazy expects. Render sites are wrapped
// in <Suspense fallback={null}> (a modal popping in a frame late is imperceptible).
const ScreenSharePicker = lazy(() =>
  import('./components/ScreenSharePicker').then((m) => ({ default: m.ScreenSharePicker })),
);
const SpaceSetupModal = lazy(() =>
  import('./components/SpaceSetupModal').then((m) => ({ default: m.SpaceSetupModal })),
);
const RoomModal = lazy(() => import('./components/RoomModal').then((m) => ({ default: m.RoomModal })));
const ReportProblemModal = lazy(() =>
  import('./components/ReportProblemModal').then((m) => ({ default: m.ReportProblemModal })),
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const SpaceSettingsModal = lazy(() =>
  import('./components/SpaceSettingsModal').then((m) => ({ default: m.SpaceSettingsModal })),
);
const RoomSettingsModal = lazy(() =>
  import('./components/RoomSettingsModal').then((m) => ({ default: m.RoomSettingsModal })),
);
import { AboutModal } from './components/AboutModal';
import { stopAllSpeech } from './lib/voiceOut';

const DROP_HINTS: Record<BentoDropAction, React.ReactNode> = {
  'split-top': <><PanelTop size={14} />Stack above</>,
  'split-bottom': <><PanelBottom size={14} />Stack below</>,
  'tab-merge': <><Layers size={14} />Add as tab</>,
  'column-before': <><Columns2 size={14} />Side by side</>,
  'column-after': <><Columns2 size={14} />Side by side</>,
  'tab-move': null,
};

export function App(): React.JSX.Element {
  const iceServers = useMemo(() => window.chickadee?.iceServers ?? [], []);
  const signaling = useSignaling();
  // A fresh object each render around stable members: picked once, so the memoized ChatEngine skips App's renders.
  const { subscribe, send, setMirror } = signaling;
  const chatSignaling = useMemo(() => ({ subscribe, send, setMirror }), [subscribe, send, setMirror]);
  // Presence by slice: none of these moves on a speaking edge.
  const status = usePresence((s) => s.status);
  const cantConnect = useCantConnect();
  const members = usePresence(selectMembers, sameMembers);

  useProfileSync({ setMirror: signaling.setMirror });
  const userId = useMemo(() => store.getUserId(), []);
  const selfColor = useSelfColor();
  const stageHolder = useStageHolder();
  // Custom cue sounds play whether or not Settings ever opens.
  useEffect(loadCustomSfx, []);
  useEffect(() => {
    void window.chickadee.report.takeCrash().then((crashed) => {
      if (!crashed) return;
      // Not "closed": a GPU or renderer crash leaves a dump too, and the app survives a GPU one.
      showToast('Chickadee recorded a crash', {
        ms: 15_000,
        action: { label: 'Report', icon: Bug, run: () => openModal({ kind: 'report' }) },
      });
    });
  }, []);
  const modal = useOpenModal();
  usePeerMesh(signaling, { iceServers, userId });
  useRelock(signaling.subscribe);
  const carriedMembers = useRemoteMedia((s) => s.carried.map(({ id, userId }) => ({ id, userId })), sameMembers);
  // A carried peer keeps its tile until it arrives on the new server or its grace ends.
  const tileMembers = useMemo(
    () => [...members, ...carriedMembers.filter((c) => !members.some((m) => m.userId === c.userId))],
    [members, carriedMembers],
  );

  const [displayName] = useSetting('displayName');
  const currentRoomId = useCurrentRoom();
  const {
    spaces,
    currentSpaceId,
    rooms,
  } = useSpaces(signaling, userId);
  const [compactMode] = useSetting('compactMode');

  // Focus/visibility (gates animations, video decode and the video we ask for).
  const { windowFocused, windowVisible } = useWindowFocus();
  const [sidebarSide] = useSetting('sidebarSide');
  const [controlBarSide] = useSetting('controlBarSide');
  const [chatEnabled] = useSetting('chatEnabled');

  const activeSpace = spaces.find((s) => s.id === currentSpaceId);

  const currentRoom = rooms.find((r) => r.id === currentRoomId) ?? null;

  const onboardingNeeded = !displayName;
  const inRoom = currentRoomId !== null;

  // One owner of whether the mic is open. Push-to-talk, mute, the voice gate and
  // the input mode all feed it, and it is the only caller of setMicEnabled left.
  const voice = useVoiceGate({
    inRoom,
    setMirror: signaling.setMirror,
  });
  const deafened = voice.deafened;
  // What the mic button reflects: muted or deafened, independent of mode
  // and of the transient transmit gate (so it doesn't flicker with VAD/PTT).
  const micButtonOn = !voice.muted;
  const rawUsers = useSpacePresence(rooms);

  // The USERS list shows only OTHER users: self is already the control bar's profile button.
  const users = useMemo(
    () => rawUsers
      .filter((u) => u.id !== userId)
      .map((u) => ({ ...u, avatarUrl: u.avatarUrl ?? undefined })),
    [rawUsers, userId],
  );

  // Looked up rather than stored, so a room deleted while its settings are open just closes them.
  const roomSettingsRoom = modal?.kind === 'roomSettings' ? rooms.find((r) => r.id === modal.roomId) ?? null : null;
  // ...and forgotten, because room ids are slugs: a later "general" (every Space has
  // one) would otherwise reopen them out of nowhere.
  useEffect(() => {
    if (modal?.kind === 'roomSettings' && !roomSettingsRoom) closeModal();
  }, [modal, roomSettingsRoom]);

  useSpaceSync({
    subscribe: signaling.subscribe,
    send: signaling.send,
    currentSpaceId,
    connected: status === 'connected',
    userId,
  });

  // Both halves of this client's presence (the enum + the custom status line)
  // live in one hook because they ride one `status-state` message and must
  // never be sent apart. Also owns the local-only expiry auto-clear.
  useCustomStatus(signaling.setMirror, windowFocused);
  useAutoAway();

  // Before paint, so the first frame already has the sidebar's width and the dock's bounds.
  useLayoutEffect(startPanelLayout, []);
  const columns = usePanelLayout((layout) => layout.columns);
  const stageChat = usePanelLayout((layout) => layout.stageChat);
  const showCompactPanels = usePanelLayout((layout) => layout.compactPanels);
  const rail = usePanelLayout((layout) => layout.rail);

  const toggleCompactMode = useCallback(() => writeSetting('compactMode', !readSetting('compactMode')), []);

  const { dragState: bentoDrag, startBentoDrag } = useBentoDrag();

  // Stage (spotlight) slot: screen-share auto-claim, being taken over, and the
  // reconnect re-claim; the intent and take-over live in lib/stageSlot.ts.
  useStageSlotSync(signaling.subscribe);

  // P2P file transfers to space members (USERS-row send button + drag-drop +
  // accept modal + the floating transfer tray), and the shared folder's pulls.
  const fileTransfers = useFileTransfers({
    send: signaling.send,
    subscribe: signaling.subscribe,
    iceServers,
    windowFocused,
    onSettled: (status) => {
      if (status === 'done') playCue('transfer-done');
      else if (status === 'error') playCue('transfer-failed');
    },
    setMirror: signaling.setMirror,
  });
  const { sendFilesTo } = fileTransfers;
  const lacksKey = useLacksSpaceKey();
  const incomingOffer = fileTransfers.incomingOffer;

  // electron-updater bridge (NSIS-installed builds only, no-op on portable/dev).
  const appUpdate = useAppUpdate(inRoom);

  const soundboard = useSoundboard({
    send: signaling.send,
    subscribe: signaling.subscribe,
    setMirror: signaling.setMirror,
    iceServers,
  });

  const { arrivedUserIds } = usePresenceEvents({
    currentRoomId,
    currentRoomName: currentRoom?.label ?? '',
    windowVisible,
    windowFocused,
  });

  // One definition of what each bindable action DOES, so the key path and the
  // MIDI path can never drift. `start`/`stop` exist only for the three actions
  // with a Hold mode; everything else is toggle-only.
  const keybindActions: Record<KeybindSettingKey, KeybindAction> = {
    ...voice.actions,
    cameraKey: { toggle: toggleCamera },
    screenShareKey: {
      toggle: () => {
        if (readLocalCapture().screen) stopScreenShare();
        else if (inRoom) openModal({ kind: 'screenPicker' });
      },
    },
    watchStageKey: {
      toggle: () => {
        const h = stageHolder.holder;
        if (h && !h.self) toggleWatch(h.userId);
      },
    },
    chatPanelKey: { toggle: () => togglePanel('chat') },
    soundboardPanelKey: { toggle: () => togglePanel('soundboard') },
    soundboardStopKey: { toggle: soundboard.stopAll },
    soundboardMuteKey: { toggle: toggleLocalSoundboardMute },
    ttsToggleKey: { toggle: toggleReadAloud },
    speakForMeKey: { toggle: () => writeSetting('speakForMe', !readSetting('speakForMe')) },
    ttsStopKey: { toggle: stopAllSpeech },
    leaveRoomKey: { toggle: leaveRoom },
    compactModeKey: { toggle: toggleCompactMode },
    dndKey: { toggle: () => writeSetting('status', readSetting('status') === 'dnd' ? 'online' : 'dnd') },
  };

  const keybinds = useKeybinds({
    actions: keybindActions,
    triggerPosition: soundboard.triggerPosition,
    toggleGroup: soundboard.toggleGroup,
  });

  useMidiTriggers({
    onPress: (id) => keybinds.dispatch(id, 'press', 'midi'),
    onRelease: (id) => keybinds.dispatch(id, 'release', 'midi'),
  });

  useInviteLinks();
  useTraySync({
    currentRoomLabel: currentRoom?.label ?? null,
    muted: voice.muted,
    deafened: voice.deafened,
    handleToggleMic: voice.toggleMute,
    toggleDeafen: voice.toggleDeafen,
  });

  // A tile/stream is only truly on-screen when the window is visible AND not docked
  // to the sidebar. Drives the incoming-video detach so a docked user stops decoding.
  const mediaVisible = windowVisible && !compactMode;

  const { view: stageView, stream: stageStream } = useStageView(stageHolder.holder);
  const stageWindow = useStageWindow();
  const fillScreenState = useFillScreen({
    active: stageView != null && stageView.show !== 'watch' && !compactMode && !stageWindow,
  });
  // Fill screen hides the filmstrip, as a hidden shell does beside the stage window: only the stage holder is asked for video.
  useVideoOptIn(
    signaling.setMirror,
    windowVisible,
    fillScreenState.fillScreen || (stageWindow && !mediaVisible) ? (stageView?.userId ?? '') : null,
    stageWindow?.visible ?? false,
  );
  // Once per holder and kind, so a window closed by hand stays closed until the stage changes hands.
  const othersStage = stageView && !stageView.self ? `${stageView.userId}:${stageView.kind}` : null;
  useEffect(() => {
    if (othersStage && readSetting('stagePopOut') && !readStageWindow()) popOutStage();
  }, [othersStage]);
  const tileVisible = mediaVisible && !fillScreenState.fillScreen;

  const cameraPeerIds = usePresence(
    (s) => s.peers.filter((p) => p.cameraOn).map((p) => p.id),
    samePresenceList,
  );
  const cameraSelf = useLocalCapture((s) => s.camera != null);
  const [showOwnTile] = useSetting('showOwnTile');
  const [showNonVideoTiles] = useSetting('showNonVideoTiles');
  const hiddenTiles = useMemo(
    () => hiddenTileIds({
      selfVideo: cameraSelf,
      peers: tileMembers.map(({ id }) => ({ id, video: cameraPeerIds.includes(id) })),
      showOwnTile,
      showNonVideoTiles,
    }),
    [cameraSelf, tileMembers, cameraPeerIds, showOwnTile, showNonVideoTiles],
  );

  const aloneIn = inRoom && tileMembers.length === 0 && !stageView ? activeSpace : undefined;
  // Camera tiles (self + peers), reused in grid and filmstrip layouts.
  const tiles = inRoom && (
    <>
      <SelfTile
        muted={!micButtonOn}
        deafened={deafened}
        windowVisible={tileVisible}
        hidden={hiddenTiles.has('self')}
      />
      {tileMembers.map(({ id, userId: peerUserId }) => {
        return (
          <PeerTile
            key={peerUserId}
            peerId={id}
            selfDeafened={deafened}
            windowVisible={tileVisible}
            arrived={arrivedUserIds.has(peerUserId)}
            hidden={hiddenTiles.has(id)}
          />
        );
      })}
      {aloneIn && <AloneTile space={aloneIn} userId={userId} rooms={rooms} users={users} />}
    </>
  );

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && (e.key === ',' || e.key === '<') && !onboardingNeeded) {
        e.preventDefault();
        // Closes Settings, but never opens it over another overlay.
        if (readOpenModal()?.kind === 'settings') closeModal();
        else if (!overlayOpen()) openModal({ kind: 'settings', tab: 'profile' });
        return;
      }
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !overlayOpen() &&
        isPanelAvailable('chat') &&
        !isTextEntryTarget(document.activeElement)
      ) {
        e.preventDefault();
        if (!isPanelShown('chat')) showPanel('chat');
        requestAnimationFrame(() => {
          document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus();
        });
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onboardingNeeded]);

  const whisperTo = useCallback(
    (id: string) => {
      showPanel('chat');
      readLiveChat()?.openThread(threadKey([id], userId));
    },
    [userId],
  );

  // A panel that throws stays in its own frame, so the rest of the app and the call go on.
  const renderPanel = (id: PanelId, embedded = false): React.JSX.Element => (
    <ErrorBoundary fallback={(reset) => <PanelCrash panel={id} embedded={embedded} onRetry={reset} />}>
      {panelBody(id, embedded)}
    </ErrorBoundary>
  );

  const panelBody = (id: PanelId, embedded: boolean): React.JSX.Element => {
    switch (id) {
      case 'chat':
        return (
          <LiveChatPanelHost
            soundboard={soundboard}
            embedded={embedded}
            onStartDrag={(e) => startBentoDrag('chat', e)}
            toasts={stageChat && toasts}
          />
        );
      case 'soundboard':
        return (
          <SoundboardPanel
            embedded={embedded}
            onStartDrag={(e) => startBentoDrag('soundboard', e)}
            soundboard={soundboard}
            selfAccent={selfColor}
          />
        );
    }
  };

  const updateReady = appUpdate.status === 'downloaded';
  const update = (): void => {
    if (updateReady) {
      appUpdate.install();
      return;
    }
    openModal({ kind: 'about', tab: 'about' });
    appUpdate.check();
  };
  // The lounge card says why we are not connected, so the connection toast steps aside for it.
  const loungeExplains = !!cantConnect && !!currentSpaceId && !inRoom && !compactMode && columns.length === 0;
  const toasts = <Toasts onReconnect={signaling.reconnect} onUpdate={update} updateReady={updateReady} hideConnection={loungeExplains} />;
  const transferTray = (
    <TransferTray
      cards={fileTransfers.cards}
      onCancel={fileTransfers.cancel}
      onDismiss={fileTransfers.dismiss}
      onShowInFolder={fileTransfers.showInFolder}
      onRetry={fileTransfers.retry}
    />
  );
  const updateCard = !appUpdate.hidden && (
    <UpdateCard
      status={appUpdate.status}
      version={appUpdate.version}
      releaseNotes={appUpdate.releaseNotes}
      onInstall={appUpdate.install}
      onDismiss={appUpdate.dismiss}
    />
  );

  const stage =
    stageView && stageHolder.holder ? (
      <Stage
        view={stageView}
        stream={stageStream}
        holder={stageHolder.holder}
        fillScreen={stageWindow ? stageWindow.fullScreen : fillScreenState.fillScreen}
        onToggleFillScreen={stageWindow ? () => stageWindowControl('fullscreen') : fillScreenState.toggleFillScreen}
        selfMuted={!micButtonOn}
        selfDeafened={deafened}
        windowVisible={stageWindow ? stageWindow.visible : mediaVisible}
        watcherNames={stageHolder.watcherNames}
        inWindow={stageWindow != null}
      />
    ) : null;
  const stageTitle = !stageView || !stageHolder.holder ? 'Stage' : stageView.self ? `Your ${stageView.kind}` : `${stageHolder.holder.name}'s ${stageView.kind}`;

  return (
    <div
      className={`app${windowFocused ? '' : ' app--unfocused'}${compactMode ? ' app--compact' : ''}${rail ? ' app--rail' : ''}${showCompactPanels ? ' app--compact-panels' : ''}${fillScreenState.fillScreen ? ' app--fillscreen' : ''}${sidebarSide === 'right' ? ' app--sidebar-right' : ''}${controlBarSide === 'top' ? ' app--bar-top' : ''}${inRoom ? '' : ' app--lobby'}`}
      data-bento-drag={bentoDrag?.dragged}
    >
      <TitleBar
        compact={compactMode}
        onToggleCompact={toggleCompactMode}
        onCheckForUpdates={appUpdate.check}
        pendingUpdate={appUpdate.hidden && appUpdate.status === 'downloaded'}
        onShowUpdate={appUpdate.show}
      />

      <div className={`app-body${columns.length > 0 ? ' app-body--panels' : ''}${stageChat ? ' app-body--stage-chat' : ''}`}>
        <FloatLayer />

        <Sidebar
          rooms={rooms}
          users={users}
          arrivedUserIds={arrivedUserIds}
          onSendFile={fileTransfers.sendFileTo}
          onDropFiles={sendFilesTo}
          onWhisper={whisperTo}
          onToggleSelfMute={voice.toggleMute}
          footer={
            compactMode ? (
              <>
                {!rail && updateCard}
                {toasts}
                {transferTray}
                <SidebarLive />
              </>
            ) : null
          }
        />

        <div className="main">
          {inRoom ? (
            <>
              {stageWindow && (
                <div className="stage-strip bento-tile">
                  {stageView?.kind === 'camera' ? <Video size={16} className="stage-strip__mark" /> : <Monitor size={16} className={stageView ? 'stage-strip__mark' : undefined} />}
                  <span className="stage-strip__title">{stageTitle}</span>
                  <span className="stage-strip__note">In its own window</span>
                  <button className="btn btn--secondary stage-strip__back" onClick={returnStage}>
                    <SquareArrowDownLeft size={16} />
                    Bring back
                  </button>
                </div>
              )}
              <RoomLayout
                stage={stageWindow ? null : stage}
                count={tileMembers.length + 1 - hiddenTiles.size + (aloneIn ? 1 : 0)}
                tiles={tiles}
                toasts={!compactMode && toasts}
              />
            </>
          ) : (
            columns.length === 0 && (
              <div className="empty-lounge">
                <div className="empty-lounge__card">
                  <Logo size={72} className="empty-lounge__bird" />
                  {currentSpaceId && cantConnect ? (
                    <>
                      <h2>Can't connect to this Space</h2>
                      <p className="empty-lounge__error"><CircleAlert size={14} className="danger-mark" aria-hidden />{cantConnect.words}</p>
                      {cantConnect.remedy && (
                        <div className="empty-lounge__actions">
                          <button className="btn btn--primary" onClick={cantConnect.remedy === 'update' ? update : signaling.reconnect}>
                            {cantConnect.remedy === 'update' ? (updateReady ? 'Restart & Update' : 'Update') : 'Reconnect'}
                          </button>
                        </div>
                      )}
                    </>
                  ) : currentSpaceId && lacksKey ? (
                    <>
                      <h2>Calls here need the full invite code</h2>
                      <p>Paste the invite code a friend sent you.</p>
                      <InviteCodeField />
                    </>
                  ) : currentSpaceId ? (
                    <>
                      <h2>Pick a room to start a call</h2>
                      {chatEnabled && <p>Or press <kbd className="kbd">/</kbd> to chat with the Space.</p>}
                    </>
                  ) : spaces.length > 0 ? (
                    <h2>Pick a space to continue</h2>
                  ) : (
                    <>
                      <h2>No Spaces yet</h2>
                      <p>Create a Space or join one with an invite code.</p>
                      <div className="empty-lounge__actions">
                        <AddSpaceButton />
                      </div>
                    </>
                  )}
                </div>
              </div>
            )
          )}
        </div>

        {columns.length > 0 && (
          <div className="panel-region">
            <BentoSlotView columns={columns} renderPanel={renderPanel} onStartDrag={startBentoDrag} />
          </div>
        )}

        <ControlBar
          online={status === 'connected'}
          voice={voice}
          onReact={(emoji) => readLiveChat()?.react(emoji)}
          onLeave={leaveRoom}
          fillScreen={fillScreenState.fillScreen}
        />

        {!inRoom && !compactMode && !stageChat && toasts}

        {bentoDrag?.ghost && (
          <div
            key={`${bentoDrag.target}-${bentoDrag.action}`}
            className="bento-snap-ghost"
            style={{
              left: bentoDrag.ghost.left,
              top: bentoDrag.ghost.top,
              width: bentoDrag.ghost.width,
              height: bentoDrag.ghost.height,
            }}
          >
            {DROP_HINTS[bentoDrag.action!] && (
              <span className="bento-snap-ghost__hint">{DROP_HINTS[bentoDrag.action!]}</span>
            )}
          </div>
        )}
      </div>

      <WindowBoundary>
        {modal?.kind === 'screenPicker' && (
          <Suspense fallback={null}>
            <ScreenSharePicker
              onPick={(id, withAudio) => {
                closeModal();
                startScreenShare(id, withAudio);
              }}
              onClose={closeModal}
            />
          </Suspense>
        )}
      </WindowBoundary>

      <UserMenuHost onWhisper={whisperTo} onSendFile={fileTransfers.sendFileTo} />

      <StageTakeoverPrompt />
      <SfxEvents />
      <ChatEngine
        signaling={chatSignaling}
        iceServers={iceServers}
        displayName={displayName}
        userId={userId}
        spaceId={currentSpaceId}
        roomId={currentRoomId}
        enabled={chatEnabled}
        spaceChatOff={activeSpace?.spaceChatOff ?? false}
        windowFocused={windowFocused}
      />

      <FolderBrowserHost
        loadCatalog={fileTransfers.loadCatalog}
        download={fileTransfers.download}
        poll={windowFocused}
      />

      {incomingOffer && (
        <IncomingOfferPrompt
          key={incomingOffer.transferId}
          offer={incomingOffer}
          accept={fileTransfers.acceptIncoming}
          decline={fileTransfers.declineIncoming}
        />
      )}

      {!compactMode && transferTray}

      {(!compactMode || rail) && updateCard}

      {(onboardingNeeded || modal?.kind === 'spaceSetup') && (
        <Suspense
          fallback={onboardingNeeded && <div className="backdrop backdrop--scrim backdrop--modal backdrop--onboarding" />}
        >
          <SpaceSetupModal
            needsName={onboardingNeeded}
            initialAction={modal?.kind === 'spaceSetup' ? modal.action : 'join'}
            initialCode={modal?.kind === 'spaceSetup' ? modal.code : undefined}
            onClose={closeModal}
          />
        </Suspense>
      )}
      <OnboardingExit onboarding={onboardingNeeded} />

      {/* First-run setup stays outside: closing cannot help a window that onboarding reopens. */}
      <WindowBoundary>
        {modal?.kind === 'createRoom' && (
          <Suspense fallback={null}>
            <RoomModal onClose={closeModal} />
          </Suspense>
        )}

        {modal?.kind === 'report' && (
          <Suspense fallback={null}>
            <ReportProblemModal onClose={closeModal} />
          </Suspense>
        )}

        {roomSettingsRoom && (
          <Suspense fallback={null}>
            <RoomSettingsModal
              room={roomSettingsRoom}
              onClearChat={() => readLiveChat()?.clearLog(roomSettingsRoom.id)}
              onClose={closeModal}
            />
          </Suspense>
        )}
        {modal?.kind === 'about' && (
          <AboutModal
            initialTab={modal.tab}
            onClose={closeModal}
            updateStatus={appUpdate.status}
            updateVersion={appUpdate.version}
            updateError={appUpdate.error}
            onCheckForUpdates={appUpdate.check}
            onInstall={appUpdate.install}
          />
        )}
        {modal?.kind === 'settings' && (
          <Suspense fallback={null}>
            <SettingsModal
              initialTab={modal.tab}
              initialSection={modal.section}
              initialRow={modal.row}
              onClearChatHistory={() => readLiveChat()?.clearView()}
              onClose={closeModal}
            />
          </Suspense>
        )}

        {modal?.kind === 'spaceSettings' && (
          <Suspense fallback={null}>
            <SpaceSettingsModal spaceId={modal.spaceId} initialTab={modal.tab} onClose={closeModal} />
          </Suspense>
        )}
        {stageWindow && (
          <StageWindow win={stageWindow} title={stageTitle}>
            {stage}
          </StageWindow>
        )}
      </WindowBoundary>
    </div>
  );
}
