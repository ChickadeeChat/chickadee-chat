import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Video,
  VideoOff,
  ScreenShare,
  ScreenShareOff,
  DoorOpen,
  ChevronDown,
  Smile,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  FolderOpen,
  Gamepad2,
} from 'lucide-react';
import { AvatarBadge } from './AvatarBadge';
import { AudioDeviceMenu } from './AudioDeviceMenu';
import { InputModeMenu } from './InputModeMenu';
import { VideoMenu } from './VideoMenu';
import { ReactionPopover } from './ReactionPopover';
import { RoleStar } from './RoleStar';
import { SelfStatusMenu } from './sidebar/SelfStatusMenu';
import { INPUT_MODE_ICONS, INPUT_MODE_LABELS } from '../lib/inputModes';
import { useOverlayOpen } from '../lib/overlays';
import { useSetting } from '../hooks/useSetting';
import { useTransmitting } from '../hooks/useTransmitting';
import { useOwnCustomStatus } from '../hooks/useCustomStatus';
import { useSelfUser } from '../hooks/useProfileSync';
import { useShareHost } from '../hooks/useSharedFolderHost';
import { cycleInputMode, type VoiceGate } from '../hooks/useVoiceGate';
import { useRole } from '../lib/roles';
import { useRoomFeatureOff } from '../lib/roomFeatures';
import { store, writeSetting } from '../lib/settings';
import { formatStatusExpiry, formatStatusLine, statusLineOf } from '../lib/customStatus';
import { usePlaying } from '../lib/playing';
import { shareLabel } from '../lib/sharedFolderPolicy';
import { useCurrentRoom } from '../hooks/useCurrentRoom';
import { stopScreenShare, toggleCamera, useLocalCapture } from '../lib/localCapture';
import { useControlBarMenus, type BarMenu } from '../hooks/useControlBarMenus';
import { openModal } from '../lib/modals';

export type ButtonState = 'default' | 'muted' | 'leave' | 'fade' | 'live';

export function ControlButton({
  icon: Icon,
  label,
  state = 'default',
  disabled,
  title,
  onClick,
  speaking,
  dot,
  onContextMenu,
}: {
  icon: LucideIcon;
  label: string;
  state?: ButtonState;
  disabled?: boolean;
  title?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  speaking?: boolean;
  dot?: boolean;
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}): React.JSX.Element {
  return (
    <button
      className={`ctrl-btn ctrl-btn--${state}`}
      onContextMenu={onContextMenu}
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-label={label}
    >
      <Icon size={20} className={speaking ? 'ctrl-btn__icon--speaking' : undefined} />
      {dot && <span className="live-dot" />}
    </button>
  );
}

/** Pulses while we transmit: the one part of the bar our own speaking edge re-renders. */
function InputModeButton(props: Omit<Parameters<typeof ControlButton>[0], 'speaking'>): React.JSX.Element {
  const transmitting = useTransmitting();
  return <ControlButton {...props} speaking={transmitting} />;
}

/** Avatar plus name, role, shared-folder mark and status line: one button opening the status menu. */
function BarProfile({ online }: { online: boolean }): React.JSX.Element {
  // Who can browse this client's shared folder here; absent while nobody can.
  const sharingLabel = useShareHost(shareLabel);
  const { name, color, avatarUrl, status } = useSelfUser();
  const { customStatus, customStatusExpiresAt } = useOwnCustomStatus();
  const role = useRole(store.getUserId());
  const [menu, setMenu] = useState<{ anchor: DOMRect; focusStatus: boolean } | null>(null);

  const line = statusLineOf(customStatus, usePlaying((s) => s.playing));
  const statusLine = formatStatusLine(line.emoji, line.text);
  // Only the local user sees the countdown: the deadline is a client-only
  // timestamp, so no peer could render it even if we wanted them to.
  const countdown = formatStatusExpiry(customStatusExpiresAt, Date.now());

  return (
    <div className="control-bar__profile">
      <button
        className="control-bar__profile-btn"
        onClick={(e) => {
          // Read the rect SYNCHRONOUSLY here, never inside the updater below:
          // React resets `currentTarget` to null once the handler returns, and
          // a functional updater runs after that, so reading it there throws.
          // Anchored on the avatar: the button can span half the bar.
          const anchor = e.currentTarget.firstElementChild!.getBoundingClientRect();
          const focusStatus = (e.target as Element).closest('.control-bar__status') !== null;
          setMenu((prev) => (prev ? null : { anchor, focusStatus }));
        }}
        aria-label="Change status"
        title={[name || 'You', statusLine, line.other].filter(Boolean).join('\n')}
      >
        <AvatarBadge
          avatarUrl={avatarUrl}
          name={name}
          color={color}
          status={online ? status : 'offline'}
        />
        <span className="control-bar__meta" style={{ '--user-accent': color } as React.CSSProperties}>
          <span className="control-bar__name">
            <span className="control-bar__name-text">{name || 'You'}</span>
            {role && <RoleStar role={role} />}
            {sharingLabel && (
              <span className="control-bar__sharing" title={sharingLabel} role="img" aria-label={sharingLabel}>
                <FolderOpen size={12} />
              </span>
            )}
          </span>
          {statusLine && (
            <span className="control-bar__status">
              <span className="control-bar__status-text">
                {line.game && <Gamepad2 size={12} className="status-game" />}
                {statusLine}
              </span>
              {countdown && !line.game && <span className="control-bar__status-expiry">{countdown}</span>}
            </span>
          )}
        </span>
      </button>
      {menu && (
        <SelfStatusMenu anchorRect={menu.anchor} focusStatus={menu.focusStatus} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}

interface ControlBarProps {
  online: boolean;
  voice: Pick<VoiceGate, 'muted' | 'deafened' | 'toggleMute' | 'toggleDeafen'>;
  onReact: (emoji: string) => void;
  onLeave: () => void;
  /** Fill screen (toggled from the stage video itself) puts the bar into floating/auto-hide mode. */
  fillScreen: boolean;
}

/** The one control bar: profile at the sidebar end, controls at the far end. */
export function ControlBar({
  online,
  voice,
  onReact,
  onLeave,
  fillScreen,
}: ControlBarProps): React.JSX.Element {
  // The room's settings switch reactions off: the button stays, disabled, and says why.
  const reactionsOff = useRoomFeatureOff('reactions');
  // The stage group and Leave exist only in a room; the dock has no stage, so no stage group.
  const inRoom = useCurrentRoom() !== null;
  const [compact] = useSetting('compactMode');
  const menus = useControlBarMenus(inRoom, compact);
  const menu = menus.open?.menu ?? null;
  const micFailed = useLocalCapture((s) => s.micFailed);
  const cameraEnabled = useLocalCapture((s) => s.camera != null);
  const sharingScreen = useLocalCapture((s) => s.screen != null);
  const overlayOpen = useOverlayOpen();
  const micEnabled = !voice.muted;
  const [activeVideoMode] = useSetting('defaultVideoAction');
  const [inputMode] = useSetting('inputMode');
  const [reactionsEnabled] = useSetting('reactionsEnabled');
  const [reactionsButtonEnabled] = useSetting('reactionsButtonEnabled');
  const isBroadcasting = cameraEnabled || sharingScreen;
  // The button runs the source the video menu's tab picks; a dot marks the other one while it runs.
  // With both live it splits Share | Camera, the tabs' order, the camera half keeping the button's place.
  const paired = cameraEnabled && sharingScreen;
  const cameraMode = paired || activeVideoMode === 'camera';
  // Leaving the split by any path (a half, a key, a take-over) picks the source still live; layout, so the stale tab never paints.
  const wasPaired = useRef(paired);
  useLayoutEffect(() => {
    if (wasPaired.current && !paired && isBroadcasting) writeSetting('defaultVideoAction', cameraEnabled ? 'camera' : 'screen');
    wasPaired.current = paired;
  }, [paired, isBroadcasting, cameraEnabled]);
  const pickedLive = cameraMode ? cameraEnabled : sharingScreen;
  const showStage = inRoom && !compact;
  const showReact = showStage && reactionsEnabled && reactionsButtonEnabled;
  const { closeMenu } = menus;

  // A popover opened before reactions were switched off would still send them,
  // and each would float locally while reaching nobody.
  useEffect(() => {
    if (reactionsOff) closeMenu('reaction');
  }, [reactionsOff, closeMenu]);

  const toggleShare = (): void => {
    menus.close();
    if (sharingScreen) stopScreenShare();
    else openModal({ kind: 'screenPicker' });
  };

  const menuOnRightClick = (menu: BarMenu) => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    menus.openMenu(menu, e.currentTarget.getBoundingClientRect());
  };

  // Published on the shell so the compact dock's sidebar resize handle can run on past the bar beside it.
  const barRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let height = -1;
    const observer = new ResizeObserver(() => {
      // Width changes on every window resize; only a new height is worth a style write.
      if (el.offsetHeight === height) return;
      height = el.offsetHeight;
      el.parentElement?.style.setProperty('--bar-height', `${height}px`);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const className = fillScreen
    ? `control-bar bento-tile control-bar--overlay${overlayOpen ? ' control-bar--pinned' : ''}`
    : 'control-bar bento-tile';
  return (
    <footer className={className} ref={barRef}>
      <BarProfile online={online} />
      <div className="control-bar__controls">
        <div className="control-bar__audio">
          <div className="ctrl-group">
            <ControlButton
              icon={micEnabled ? Mic : MicOff}
              label={micEnabled ? 'Mute' : 'Unmute'}
              state={micEnabled ? 'default' : 'muted'}
              disabled={inRoom && micFailed}
              title={inRoom && micFailed ? 'No microphone' : (micEnabled ? 'Mute' : 'Unmute')}
              onClick={voice.toggleMute}
              onContextMenu={menuOnRightClick('input')}
            />
            <button
              className="ctrl-btn--chevron"
              title="Input settings"
              aria-label="Input settings"
              aria-expanded={menu === 'input'}
              onClick={(e) => menus.openMenu('input', e.currentTarget.getBoundingClientRect())}
            >
              <ChevronDown size={12} />
            </button>
          </div>

          <div className="ctrl-group">
            <ControlButton
              icon={voice.deafened ? HeadphoneOff : Headphones}
              label={voice.deafened ? 'Undeafen' : 'Deafen'}
              state={voice.deafened ? 'muted' : 'default'}
              title={voice.deafened ? 'Undeafen' : 'Deafen'}
              onClick={voice.toggleDeafen}
              onContextMenu={menuOnRightClick('output')}
            />
            <button
              className="ctrl-btn--chevron"
              title="Output settings"
              aria-label="Output settings"
              aria-expanded={menu === 'output'}
              onClick={(e) => menus.openMenu('output', e.currentTarget.getBoundingClientRect())}
            >
              <ChevronDown size={12} />
            </button>
          </div>
        </div>

        {inRoom && (
          <div className="ctrl-group">
            <InputModeButton
              icon={INPUT_MODE_ICONS[inputMode]}
              label={INPUT_MODE_LABELS[inputMode]}
              state="default"
              title="Click to cycle: Voice Activation → Push-to-Talk"
              onClick={cycleInputMode}
              onContextMenu={menuOnRightClick('inputMode')}
            />
            <button
              className="ctrl-btn--chevron"
              title="Input mode settings"
              aria-expanded={menu === 'inputMode'}
              onClick={(e) => menus.openMenu('inputMode', e.currentTarget.getBoundingClientRect())}
            >
              <ChevronDown size={12} />
            </button>
          </div>
        )}

        {showStage && (
          <div className="control-bar__stage">
            <div className="ctrl-group">
              {paired && (
                <ControlButton
                  icon={ScreenShareOff}
                  label="Stop Share"
                  state="live"
                  onClick={toggleShare}
                  onContextMenu={menuOnRightClick('video')}
                />
              )}
              <ControlButton
                icon={cameraMode ? (cameraEnabled ? VideoOff : Video) : (sharingScreen ? ScreenShareOff : ScreenShare)}
                label={cameraMode ? (cameraEnabled ? 'Stop Cam' : 'Camera') : (sharingScreen ? 'Stop Share' : 'Share')}
                state={pickedLive ? 'live' : 'default'}
                dot={isBroadcasting && !pickedLive}
                onClick={cameraMode ? toggleCamera : toggleShare}
                onContextMenu={menuOnRightClick('video')}
              />
              <button
                className="ctrl-btn--chevron"
                title="Video settings"
                aria-expanded={menu === 'video'}
                onClick={(e) => menus.openMenu('video', e.currentTarget.getBoundingClientRect())}
              >
                <ChevronDown size={12} />
              </button>
            </div>

            {showReact && (
              <div
                onMouseEnter={menus.cancelReactionCloseTimeout}
                onMouseLeave={menus.startReactionCloseTimeout}
                style={{ display: 'flex' }}
              >
                <ControlButton
                  icon={Smile}
                  label="React"
                  disabled={reactionsOff}
                  title={reactionsOff ? 'Reactions are off for this room' : undefined}
                  onClick={(e) => menus.openMenu('reaction', e.currentTarget.getBoundingClientRect())}
                />
              </div>
            )}
          </div>
        )}

        {inRoom && (
          <ControlButton
            icon={DoorOpen}
            label="Leave"
            title="Leave room"
            state="leave"
            onClick={onLeave}
          />
        )}
      </div>
      {menus.open && (menu === 'input' || menu === 'output') && (
        <AudioDeviceMenu mode={menu} onClose={menus.close} anchorRect={menus.open.anchor} />
      )}
      {menus.open && menu === 'inputMode' && inRoom && (
        <InputModeMenu onClose={menus.close} anchorRect={menus.open.anchor} />
      )}
      {menus.open && menu === 'video' && showStage && (
        <VideoMenu onClose={menus.close} anchorRect={menus.open.anchor} />
      )}
      {menus.open && menu === 'reaction' && showReact && (
        <ReactionPopover
          onReact={onReact}
          onClose={menus.close}
          anchorRect={menus.open.anchor}
          onMouseEnter={menus.handleReactionPopoverEnter}
          onMouseLeave={menus.startReactionCloseTimeout}
        />
      )}
    </footer>
  );
}
