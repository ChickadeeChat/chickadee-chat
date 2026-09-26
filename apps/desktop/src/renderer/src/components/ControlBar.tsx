import { useState, useEffect } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  ScreenShare,
  ScreenShareOff,
  PhoneOff,
  AlertTriangle,
  Headphones,
  HeadphoneOff,
  ChevronUp,
  Smile,
} from 'lucide-react';
import { INPUT_MODE_ICONS } from '../lib/inputModeIcons';
import { useDismissTimeout } from '../hooks/useDismissTimeout';
import { useTransmitting } from '../hooks/useTransmitting';

type ButtonState = 'default' | 'active' | 'leave' | 'fade' | 'danger';

function ControlButton({
  icon: Icon,
  label,
  state = 'default',
  disabled,
  title,
  onClick,
  speaking,
}: {
  icon: LucideIcon;
  label: string;
  state?: ButtonState;
  disabled?: boolean;
  title?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  speaking?: boolean;
}): React.JSX.Element {
  return (
    <button
      className={`ctrl-btn ctrl-btn--${state}`}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      <Icon size={16} className={speaking ? 'ctrl-btn__icon--speaking' : undefined} />
      <span className="ctrl-btn__label">{label}</span>
    </button>
  );
}

/** Pulses while we transmit: the one part of the bar our own speaking edge re-renders. */
function InputModeButton(props: Omit<Parameters<typeof ControlButton>[0], 'speaking'>): React.JSX.Element {
  const transmitting = useTransmitting();
  return <ControlButton {...props} speaking={transmitting} />;
}

interface ControlBarProps {
  micEnabled: boolean;
  hasMic: boolean;
  onToggleMic: () => void;
  onInputMenu: (rect: DOMRect) => void;
  cameraEnabled: boolean;
  onToggleCamera: () => void;
  sharingScreen: boolean;
  onToggleShare: () => void;
  onVideoMenu: (rect: DOMRect) => void;
  activeVideoMode: 'camera' | 'screen';
  inputMode: 'voice' | 'ptt';
  /** Cycle Voice Activation → Push-to-Talk. */
  onCycleInputMode: () => void;
  onInputModeMenu: (rect: DOMRect) => void;
  onReactMenu: (rect: DOMRect) => void;
  /** When false, the React button + its flanking divider are hidden. Caller ANDs the master enable + button-visibility settings into this one flag. */
  reactionsButtonVisible: boolean;
  /** The room's settings switch reactions off: the button stays, disabled, and says why. */
  reactionsOff: boolean;
  onLeave: () => void;
  deafened: boolean;
  onToggleDeafen: () => void;
  onOutputMenu: (rect: DOMRect) => void;
  onMouseEnterReact?: () => void;
  onMouseLeaveReact?: () => void;
  /** Fill screen (toggled from the stage video itself) puts the dock into floating/auto-hide mode. */
  fillScreen: boolean;
  /** A popover anchored to the bar is open. Its backdrop takes the hover that reveals the floating bar. */
  menuOpen: boolean;
}

export function ControlBar({
  micEnabled,
  hasMic,
  onToggleMic,
  onInputMenu,
  cameraEnabled,
  onToggleCamera,
  sharingScreen,
  onToggleShare,
  onVideoMenu,
  activeVideoMode,
  inputMode,
  onCycleInputMode,
  onInputModeMenu,
  onReactMenu,
  reactionsButtonVisible,
  reactionsOff,
  onLeave,
  deafened,
  onToggleDeafen,
  onOutputMenu,
  onMouseEnterReact,
  onMouseLeaveReact,
  fillScreen,
  menuOpen,
}: ControlBarProps): React.JSX.Element {
  const isBroadcasting = cameraEnabled || sharingScreen;
  const [leaveArmed, setLeaveArmed] = useState(false);
  const disarmLeave = useDismissTimeout(() => setLeaveArmed(false));

  useEffect(() => {
    if (!isBroadcasting && leaveArmed) {
      disarmLeave.cancel();
      setLeaveArmed(false);
    }
  }, [isBroadcasting, leaveArmed, disarmLeave]);

  const handleLeaveClick = (): void => {
    if (isBroadcasting) {
      if (!leaveArmed) {
        setLeaveArmed(true);
        disarmLeave.arm(3000);
        return;
      }
      disarmLeave.cancel();
      setLeaveArmed(false);
    }
    onLeave();
  };

  const dockClassName = fillScreen
    ? `control-bar-dock control-bar-dock--overlay${menuOpen ? ' control-bar-dock--pinned' : ''}`
    : 'control-bar-dock';
  return (
    <div className={dockClassName}>
      <footer className="control-bar">
        <div className="ctrl-group">
          <ControlButton
            icon={micEnabled ? Mic : MicOff}
            label={micEnabled ? 'Mute' : 'Unmute'}
            state={micEnabled ? 'default' : 'active'}
            disabled={!hasMic}
            title={hasMic ? '' : 'No microphone'}
            onClick={onToggleMic}
          />
          <button
            className="ctrl-btn--chevron"
            title="Input settings"
            onClick={(e) => onInputMenu(e.currentTarget.getBoundingClientRect())}
          >
            <ChevronUp size={11} />
          </button>
        </div>

        <div className="ctrl-group">
          <ControlButton
            icon={deafened ? HeadphoneOff : Headphones}
            label={deafened ? 'Undeafen' : 'Deafen'}
            state={deafened ? 'active' : 'default'}
            onClick={onToggleDeafen}
          />
          <button
            className="ctrl-btn--chevron"
            title="Output settings"
            onClick={(e) => onOutputMenu(e.currentTarget.getBoundingClientRect())}
          >
            <ChevronUp size={11} />
          </button>
        </div>

        <div className="ctrl-group">
          <InputModeButton
            icon={INPUT_MODE_ICONS[inputMode]}
            label={inputMode === 'ptt' ? 'Push-Talk' : 'Voice'}
            state="default"
            title="Click to cycle: Voice Activation → Push-to-Talk"
            onClick={onCycleInputMode}
          />
          <button
            className="ctrl-btn--chevron"
            title="Input mode settings"
            onClick={(e) => onInputModeMenu(e.currentTarget.getBoundingClientRect())}
          >
            <ChevronUp size={11} />
          </button>
        </div>

        <div className="ctrl-group">
          <ControlButton
            icon={cameraEnabled ? VideoOff : (sharingScreen ? ScreenShareOff : (activeVideoMode === 'screen' ? ScreenShare : Video))}
            label={cameraEnabled ? 'Stop Cam' : (sharingScreen ? 'Stop Share' : (activeVideoMode === 'screen' ? 'Share' : 'Camera'))}
            state={isBroadcasting ? 'danger' : 'default'}
            onClick={() => {
              if (cameraEnabled) {
                onToggleCamera();
              } else if (sharingScreen) {
                onToggleShare();
              } else {
                if (activeVideoMode === 'screen') {
                  onToggleShare();
                } else {
                  onToggleCamera();
                }
              }
            }}
          />
          <button
            className="ctrl-btn--chevron"
            title="Video settings"
            onClick={(e) => onVideoMenu(e.currentTarget.getBoundingClientRect())}
          >
            <ChevronUp size={11} />
          </button>
        </div>

        {reactionsButtonVisible && (
          <div
            onMouseEnter={onMouseEnterReact}
            onMouseLeave={onMouseLeaveReact}
            style={{ display: 'flex', minWidth: 0 }}
          >
            <ControlButton
              icon={Smile}
              label="React"
              disabled={reactionsOff}
              title={reactionsOff ? 'Reactions are off for this room' : ''}
              onClick={(e) => onReactMenu(e.currentTarget.getBoundingClientRect())}
            />
          </div>
        )}

        <ControlButton
          icon={leaveArmed ? AlertTriangle : PhoneOff}
          label={leaveArmed ? 'Confirm' : 'Leave'}
          title={leaveArmed ? 'Confirm leave' : 'Leave room'}
          state="leave"
          onClick={handleLeaveClick}
        />
      </footer>
    </div>
  );
}
