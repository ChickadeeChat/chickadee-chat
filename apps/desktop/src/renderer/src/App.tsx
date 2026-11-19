import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
} from 'react';
import { Bug, CircleAlert, Layers, PanelTop, PanelBottom, Columns2 } from 'lucide-react';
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
import type { HealthUi } from './webrtc/connectionHealthPolicy';
import { useStageHolder, useStageView } from './hooks/useStage';
import { useChat } from './hooks/useChat';
import { Toasts } from './components/Toasts';
import { FloatLayer } from './components/FloatLayer';
import { useSpacePresence } from './hooks/useSpacePresence';
import { useCustomStatus } from './hooks/useCustomStatus';
import { useSetting } from './hooks/useSetting';
import type { KeybindSettingKey } from './lib/keybindConflicts';
import { useSpaces } from './hooks/useSpaces';
import { useSpaceSync } from './hooks/useSpaceSync';
import { useRelock } from './hooks/useRelock';
import { useModerationActions } from './hooks/useModerationActions';
import { usePanelLayout } from './hooks/usePanelLayout';
import { useProfileSync, useSelfColor } from './hooks/useProfileSync';
import { useKeybinds, type KeybindAction } from './hooks/useKeybinds';
import { useVoiceGate } from './hooks/useVoiceGate';
import { useSfxEvents } from './hooks/useSfxEvents';
import { usePresenceEvents } from './hooks/usePresenceEvents';
import { useCantConnect, usePresence } from './hooks/usePresence';
import { sameMembers, samePresenceList, selectMembers } from './lib/presence';
import { hiddenTileIds } from './lib/roomTiles';
import { loadCustomSfx } from './lib/customSfx';
import { useTraySync } from './hooks/useTraySync';
import { useStageSlotSync } from './hooks/useStageSlotSync';
import { RoomLayout } from './components/RoomLayout';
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
import { directLinkSummary, useWhisperReachVersion } from './lib/spaceCipher';
import { useLacksSpaceKey } from './lib/spaceKey';
import { Stage } from './components/Stage';
import { ChatPanelHost } from './components/ChatPanelHost';
import { SoundboardPanel } from './components/SoundboardPanel';
import { BentoSlotView } from './components/BentoSlotView';
import { useBentoDrag } from './hooks/useBentoDrag';
import type { BentoDropAction } from './lib/bentoLayout';
import type { PanelId } from './lib/sidePanels';
import { useWhisperCandidates } from './hooks/useWhisperCandidates';
import { threadKey } from './lib/whisper';
import { TransferTray } from './components/TransferTray';
import { UpdateCard } from './components/UpdateCard';
import { UserContextMenu } from './components/UserContextMenu';
import { toggleWatch } from './lib/videoSubscriptions';
import { Logo } from './components/Logo';
import { StageTakeoverPrompt } from './components/StageTakeoverPrompt';
import { FolderBrowserHost } from './components/FolderBrowserHost';
import { IncomingOfferPrompt } from './components/IncomingOfferPrompt';
import { OnboardingExit } from './components/OnboardingExit';
import { checkNetwork } from './lib/natCheck';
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
  // Presence by slice: none of these moves on a speaking edge.
  const status = usePresence((s) => s.status);
  const cantConnect = useCantConnect();
  const spotlightHolderId = usePresence((s) => s.spotlightHolderId);
  const spotlightKind = usePresence((s) => s.spotlightKind);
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
  const onLinkHealthChange = useCallback((_peerId: string, health: HealthUi) => {
    if (health === 'recovering') playCue('connection-warn');
    else if (health === 'failed' || health === 'unreachable') {
      playCue('connection-lost');
      if (health === 'unreachable') void checkNetwork(iceServers);
    } else playCue('connection-restored');
  }, [iceServers]);
  const modal = useOpenModal();
  const mesh = usePeerMesh(signaling, {
    iceServers,
    userId,
    onHealthChange: onLinkHealthChange,
  });
  useRelock(signaling.subscribe, mesh.carried);
  // A carried peer keeps its tile until it arrives on the new server or its grace ends.
  const tileMembers = useMemo(
    () => [...members, ...mesh.carried.filter((c) => !members.some((m) => m.userId === c.userId)).map(({ id, userId }) => ({ id, userId }))],
    [members, mesh.carried],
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
  useVideoOptIn(signaling.setMirror, windowVisible);
  const [sidebarSide] = useSetting('sidebarSide');
  const [controlBarSide] = useSetting('controlBarSide');
  const [chatEnabled] = useSetting('chatEnabled');
  const [whispersEnabled] = useSetting('whispersEnabled');

  const activeSpace = spaces.find((s) => s.id === currentSpaceId);

  const currentRoom = rooms.find((r) => r.id === currentRoomId) ?? null;
  const roomFeaturesOff = currentRoom?.featuresOff ?? [];
  const roomChatOff = roomFeaturesOff.includes('chat');
  const chat = useChat({
    signaling,
    iceServers,
    displayName,
    userId,
    spaceId: currentSpaceId,
    roomId: currentRoomId,
    enabled: chatEnabled,
    spaceChatOff: activeSpace?.spaceChatOff ?? false,
    roomChatOff,
    windowFocused,
  });

  const onboardingNeeded = !displayName;
  const inRoom = currentRoomId !== null;

  // One owner of whether the mic is open. Push-to-talk, mute, the voice gate and
  // the input mode all feed it, and it is the only caller of setMicEnabled left.
  const voice = useVoiceGate({
    inRoom,
    setMirror: signaling.setMirror,
  });
  const deafened = voice.deafened;
  // What the mic button reflects: the persistent mute intent, independent of mode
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

  const {
    userMenu,
    setUserMenu,
    openUserMenu,
    kickFromRoom,
    kickFromSpace,
    banUser,
    toggleSoundboardMute,
  } = useModerationActions({
    spaceOwnerId: activeSpace?.ownerId ?? null,
    userId,
    send: signaling.send,
  });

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
  const { sendFilesTo, browsable } = fileTransfers;
  // Verdicts land apart from presence, so this re-renders on them; the selectors then hand back strings that only differ when a gate does.
  useWhisperReachVersion();
  const lacksKey = useLacksSpaceKey();
  const linkableKey = usePresence((s) => directLinkSummary(s.spacePresence).linkable);
  const keyGateKey = usePresence((s) => directLinkSummary(s.spacePresence).gates);
  const linkableUserIds = useMemo(() => new Set(linkableKey ? linkableKey.split('\n') : []), [linkableKey]);
  const keyGates = useMemo(() => new Map(keyGateKey ? keyGateKey.split('\n').map((l) => l.split('\t') as [string, 'ours' | 'theirs']) : []), [keyGateKey]);
  const browsableUserIds = useMemo(() => new Set([...browsable].filter((id) => linkableUserIds.has(id))), [browsable, linkableUserIds]);
  const incomingOffer = fileTransfers.incomingOffer;

  // electron-updater bridge (NSIS-installed builds only, no-op on portable/dev).
  const appUpdate = useAppUpdate();

  // The room's soundboard / reactions are off for everyone.
  const roomSoundboardOff = roomFeaturesOff.includes('soundboard');
  const roomReactionsOff = roomFeaturesOff.includes('reactions');
  const soundboard = useSoundboard({
    send: signaling.send,
    subscribe: signaling.subscribe,
    setMirror: signaling.setMirror,
    iceServers,
    roomSoundboardOff,
  });

  const { arrivedUserIds } = usePresenceEvents({
    currentRoomId,
    currentRoomName: currentRoom?.label ?? '',
    windowVisible,
    windowFocused,
  });

  // Comma-joined ids currently sharing their screen (a '_self' sentinel plus
  // any peer with a live screenStreamId), for the screen-share start/stop cue.
  const sharingPeerIds = usePresence(
    (s) => s.peers.filter((p) => p.screenStreamId).map((p) => p.id),
    samePresenceList,
  );
  const sharingSelf = useLocalCapture((s) => s.screen != null);
  const sharingScreenIdsStr = useMemo(() => {
    const ids = [...sharingPeerIds];
    if (sharingSelf) ids.push('_self');
    return ids.sort().join(',');
  }, [sharingPeerIds, sharingSelf]);

  useSfxEvents({
    currentSpaceId,
    currentRoomId,
    micButtonOn,
    readMuted: voice.readMuted,
    inRoom,
    sharingIds: sharingScreenIdsStr,
    spotlightHolderId: spotlightHolderId,
    spotlightKind: spotlightKind,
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

  useTraySync({ currentRoomLabel: currentRoom?.label ?? null, handleToggleMic: voice.toggleMute, toggleDeafen: voice.toggleDeafen });

  // A tile/stream is only truly on-screen when the window is visible AND not docked
  // to the sidebar. Drives the incoming-video detach so a docked user stops decoding.
  const mediaVisible = windowVisible && !compactMode;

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

  // Camera tiles (self + peers), reused in grid and filmstrip layouts.
  const tiles = inRoom && (
    <>
      <SelfTile
        muted={!micButtonOn}
        deafened={deafened}
        windowVisible={mediaVisible}
        hidden={hiddenTiles.has('self')}
      />
      {tileMembers.map(({ id, userId: peerUserId }) => {
        const media = mesh.remote[id];
        return (
          <PeerTile
            key={peerUserId}
            peerId={id}
            carried={mesh.carried.find((c) => c.id === id)}
            cameraStream={media?.cameraStream ?? null}
            cameraVideoId={media?.cameraVideoId ?? null}
            cameraAudioId={media?.cameraAudioId ?? null}
            connectionState={media?.connectionState ?? 'new'}
            health={media?.health ?? 'ok'}
            keyGate={keyGates.get(id)}
            selfDeafened={deafened}
            windowVisible={mediaVisible}
            onUserContextMenu={openUserMenu}
            arrived={arrivedUserIds.has(peerUserId)}
            hidden={hiddenTiles.has(id)}
          />
        );
      })}
    </>
  );

  const { view: stageView, stream: stageStream } = useStageView(stageHolder.holder, mesh.remote);
  const fillScreenState = useFillScreen({
    active: stageView != null && stageView.show !== 'watch' && !compactMode,
  });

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

  const whisperCandidates = useWhisperCandidates(currentRoomId, userId);
  const { openThread: openChatThread } = chat;
  const whisperTo = useCallback(
    (id: string) => {
      showPanel('chat');
      openChatThread(threadKey([id], userId));
    },
    [openChatThread, userId],
  );
  const menuInRoom = !!userMenu && inRoom && members.some((p) => p.userId === userMenu.userId);
  const whisperableUserIds = useMemo(
    () => new Set(chatEnabled && whispersEnabled ? whisperCandidates.filter((c) => c.reachable).map((c) => c.userId) : []),
    [chatEnabled, whispersEnabled, whisperCandidates],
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
          <ChatPanelHost
            chat={chat}
            whisperCandidates={whisperCandidates}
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

  const update = (): void => {
    openModal({ kind: 'about', tab: 'about' });
    appUpdate.check();
  };
  // The lounge card says why we are not connected, so the connection toast steps aside for it.
  const loungeExplains = !!cantConnect && !!currentSpaceId && !inRoom && !compactMode && columns.length === 0;
  const toasts = <Toasts onReconnect={signaling.reconnect} onUpdate={update} hideConnection={loungeExplains} />;
  const transferTray = (
    <TransferTray
      cards={fileTransfers.cards}
      onCancel={fileTransfers.cancel}
      onDismiss={fileTransfers.dismiss}
      onShowInFolder={fileTransfers.showInFolder}
      onRetry={fileTransfers.retry}
    />
  );

  return (
    <div
      className={`app${windowFocused ? '' : ' app--unfocused'}${compactMode ? ' app--compact' : ''}${rail ? ' app--rail' : ''}${showCompactPanels ? ' app--compact-panels' : ''}${fillScreenState.fillScreen ? ' app--fillscreen' : ''}${sidebarSide === 'right' ? ' app--sidebar-right' : ''}${controlBarSide === 'top' ? ' app--bar-top' : ''}${inRoom ? '' : ' app--lobby'}`}
      data-bento-drag={bentoDrag?.dragged}
    >
      <TitleBar
        chatUnreadCount={chat.unread}
        compact={compactMode}
        onToggleCompact={toggleCompactMode}
        onCheckForUpdates={appUpdate.check}
        pendingUpdate={appUpdate.hidden && (appUpdate.status === 'available' || appUpdate.status === 'downloaded') ? appUpdate.status : null}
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
          browsableUserIds={browsableUserIds}
          linkableUserIds={linkableUserIds}
          whisperableUserIds={whisperableUserIds}
          onWhisper={whisperTo}
          onUserContextMenu={openUserMenu}
          onToggleSelfMute={voice.toggleMute}
          footer={
            compactMode ? (
              <>
                {toasts}
                {transferTray}
                <SidebarLive />
              </>
            ) : null
          }
        />

        <div className="main">
          {inRoom ? (
            <RoomLayout
              stage={
                stageView && stageHolder.holder ? (
                  <Stage
                    view={stageView}
                    stream={stageStream}
                    holder={stageHolder.holder}
                    fillScreen={fillScreenState.fillScreen}
                    onToggleFillScreen={fillScreenState.toggleFillScreen}
                    selfMuted={!micButtonOn}
                    selfDeafened={deafened}
                    windowVisible={mediaVisible}
                    watcherNames={stageHolder.watcherNames}
                    onUserContextMenu={openUserMenu}
                  />
                ) : null
              }
              count={tileMembers.length + 1 - hiddenTiles.size}
              tiles={tiles}
              toasts={!compactMode && toasts}
            />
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
                            {cantConnect.remedy === 'update' ? 'Update' : 'Reconnect'}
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
            <BentoSlotView columns={columns} renderPanel={renderPanel} onStartDrag={startBentoDrag} unread={{ chat: chat.unread }} />
          </div>
        )}

        <ControlBar
          online={status === 'connected'}
          voice={voice}
          onReact={chat.react}
          reactionsOff={roomReactionsOff}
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

      {userMenu && status === 'connected' && (
        <UserContextMenu
          menu={userMenu}
          reach={{
            whisperable: whisperableUserIds.has(userMenu.userId),
            browsable: browsableUserIds.has(userMenu.userId),
            linkable: linkableUserIds.has(userMenu.userId),
          }}
          inRoom={menuInRoom}
          onWhisper={whisperTo}
          onSendFile={fileTransfers.sendFileTo}
          onKickFromRoom={kickFromRoom}
          onKickFromSpace={kickFromSpace}
          onBan={banUser}
          onToggleModMute={toggleSoundboardMute}
          onClose={() => setUserMenu(null)}
        />
      )}

      <StageTakeoverPrompt />

      <FolderBrowserHost
        browsable={browsableUserIds}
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

      {!appUpdate.hidden && (
        <UpdateCard
          status={appUpdate.status}
          version={appUpdate.version}
          percent={appUpdate.percent}
          error={appUpdate.error}
          releaseNotes={appUpdate.releaseNotes}
          onDownload={appUpdate.download}
          onInstall={appUpdate.install}
          onDismiss={appUpdate.dismiss}
        />
      )}

      {(onboardingNeeded || modal?.kind === 'spaceSetup') && (
        <Suspense
          fallback={onboardingNeeded && <div className="backdrop backdrop--scrim backdrop--modal backdrop--onboarding" />}
        >
          <SpaceSetupModal
            needsName={onboardingNeeded}
            initialAction={modal?.kind === 'spaceSetup' ? modal.action : 'join'}
            onClose={onboardingNeeded ? undefined : closeModal}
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
              onClearChat={() => chat.clearLog(roomSettingsRoom.id)}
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
          />
        )}
        {modal?.kind === 'settings' && (
          <Suspense fallback={null}>
            <SettingsModal
              initialTab={modal.tab}
              initialSection={modal.section}
              initialRow={modal.row}
              onClearChatHistory={chat.clearView}
              onClose={closeModal}
            />
          </Suspense>
        )}

        {modal?.kind === 'spaceSettings' && (
          <Suspense fallback={null}>
            <SpaceSettingsModal spaceId={modal.spaceId} initialTab={modal.tab} onClose={closeModal} />
          </Suspense>
        )}
      </WindowBoundary>
    </div>
  );
}
