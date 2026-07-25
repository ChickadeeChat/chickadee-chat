import type { LucideIcon } from 'lucide-react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  ScreenShare,
  ScreenShareOff,
  PhoneOff,
  Headphones,
  HeadphoneOff,
  ChevronUp,
  Smile,
  Music2,
} from 'lucide-react';
import { INPUT_MODE_ICONS } from '../lib/inputModeIcons';

type ButtonState = 'default' | 'active' | 'leave' | 'fade';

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
  onSoundboardMenu: (rect: DOMRect) => void;
  /** When false, the Soundboard button + its flanking divider are hidden. Caller ANDs the master enable + button-visibility settings into this one flag. */
  soundboardButtonVisible: boolean;
  onLeave: () => void;
  deafened: boolean;
  onToggleDeafen: () => void;
  onOutputMenu: (rect: DOMRect) => void;
  onMouseEnterReact?: () => void;
  onMouseLeaveReact?: () => void;
  selfSpeaking: boolean;
  /** Fill screen (toggled from the stage video itself) puts the dock into floating/auto-hide mode. */
  fillScreen: boolean;
  /** Only meaningful while fillScreen — drives the floating dock's show/hide. */
  controlBarVisible: boolean;
  onMouseEnterBar?: () => void;
  onMouseLeaveBar?: () => void;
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
  onSoundboardMenu,
  soundboardButtonVisible,
  onLeave,
  deafened,
  onToggleDeafen,
  onOutputMenu,
  onMouseEnterReact,
  onMouseLeaveReact,
  selfSpeaking,
  fillScreen,
  controlBarVisible,
  onMouseEnterBar,
  onMouseLeaveBar,
}: ControlBarProps): React.JSX.Element {
  const dockClassName = fillScreen
    ? `control-bar-dock control-bar-dock--overlay${controlBarVisible ? ' control-bar-dock--visible' : ''}`
    : 'control-bar-dock';
  return (
    <div className={dockClassName}>
      <footer
        className="control-bar"
        onMouseEnter={fillScreen ? onMouseEnterBar : undefined}
        onMouseLeave={fillScreen ? onMouseLeaveBar : undefined}
      >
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
          <ControlButton
            icon={INPUT_MODE_ICONS[inputMode]}
            label={inputMode === 'ptt' ? 'Push-Talk' : 'Voice'}
            state="default"
            title="Click to cycle: Voice Activation → Push-to-Talk"
            onClick={onCycleInputMode}
            speaking={selfSpeaking}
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
            state={(cameraEnabled || sharingScreen) ? 'active' : 'default'}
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
              onClick={(e) => onReactMenu(e.currentTarget.getBoundingClientRect())}
            />
          </div>
        )}

        {soundboardButtonVisible && (
          <ControlButton
            icon={Music2}
            label="Sounds"
            onClick={(e) => onSoundboardMenu(e.currentTarget.getBoundingClientRect())}
          />
        )}


        <ControlButton icon={PhoneOff} label="Leave" state="leave" onClick={onLeave} />
      </footer>
    </div>
  );
}
