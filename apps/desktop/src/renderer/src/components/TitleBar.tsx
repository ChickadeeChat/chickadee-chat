import { MessageSquare, ChevronsLeft, Settings } from 'lucide-react';
import { PANEL_LABEL } from '@chickadee/shared';
import { Logo } from './Logo';
import { UnreadBadge } from './UnreadBadge';
import { WindowControls } from './WindowControls';
import { useSetting } from '../hooks/useSetting';

/** A horizontal, non-slanted beamed sixteenth note icon. Avoids diagonal
 *  subpixel aliasing at small sizes (14px) on the title bar. */
function BeamedSixteenthNote({
  size = 14,
  className,
  children,
}: {
  size?: number;
  className?: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M9 18V4h12v14" />
      <path d="M9 8h12" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="18" r="3" />
      {children}
    </svg>
  );
}

function BeamedSixteenthNoteOff(props: { size?: number; className?: string }): React.JSX.Element {
  return (
    <BeamedSixteenthNote {...props}>
      <path d="m2 2 20 20" />
    </BeamedSixteenthNote>
  );
}

interface TitleBarProps {
  /** Master chat enable: off removes the toggle, matching the soundboard. */
  chatToggleVisible: boolean;
  chatOpen: boolean;
  chatUnreadCount: number;
  onToggleChat: () => void;
  soundboardOpen: boolean;
  onToggleSoundboard: () => void;
  /** Caller ANDs the soundboard master enable + toggle-visibility settings into this one flag. */
  soundboardToggleVisible: boolean;
  inRoom: boolean;
  /** Chat opens in the lobby too, so its toggle follows the Space. */
  hasSpace: boolean;
  compact: boolean;
  onToggleCompact: () => void;
  onOpenAbout: () => void;
  onOpenSettings: () => void;
}

export function TitleBar({
  chatToggleVisible,
  chatOpen,
  chatUnreadCount,
  onToggleChat,
  soundboardOpen,
  onToggleSoundboard,
  soundboardToggleVisible,
  inRoom,
  hasSpace,
  compact,
  onToggleCompact,
  onOpenAbout,
  onOpenSettings,
}: TitleBarProps): React.JSX.Element {
  const [sidebarSide] = useSetting('sidebarSide');
  const [soundboardMuted] = useSetting('soundboardMuted');
  const chatBadge = <UnreadBadge count={chatUnreadCount} />;

  /** A side-panel toggle. Icon-only in both modes: the title bar is a drag
   *  region with the brand centred in it, and two labelled pills crowded that
   *  centre off-balance as soon as the second panel existed. */
  function panelToggle(
    key: string,
    Icon: React.ComponentType<{ size?: number; className?: string }>,
    label: string,
    on: boolean,
    onToggle: () => void,
    badge?: React.ReactNode,
  ): React.JSX.Element {
    const action = on ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`;
    return (
      <button
        key={key}
        className={`icon-btn title-bar__toggle-btn${on ? ' title-bar__toggle-btn--active' : ''}`}
        onClick={onToggle}
        title={action}
        aria-label={action}
      >
        <Icon size={14} />
        {badge}
      </button>
    );
  }

  const collapseBtn = (
    <button
      className="icon-btn title-bar__action-btn"
      onClick={onToggleCompact}
      title={compact ? 'Expand' : 'Collapse to sidebar'}
      aria-label={compact ? 'Expand' : 'Collapse to sidebar'}
    >
      <ChevronsLeft
        size={14}
        className={`title-bar__collapse-icon${compact !== (sidebarSide === 'right') ? ' title-bar__collapse-icon--flipped' : ''}`}
      />
    </button>
  );

  const chatToggle =
    hasSpace &&
    chatToggleVisible &&
    panelToggle('chat', MessageSquare, PANEL_LABEL.chat, chatOpen, onToggleChat, chatBadge);
  const soundboardToggle =
    inRoom &&
    soundboardToggleVisible &&
    panelToggle(
      'soundboard',
      soundboardMuted ? BeamedSixteenthNoteOff : BeamedSixteenthNote,
      PANEL_LABEL.soundboard,
      soundboardOpen,
      onToggleSoundboard,
    );

  return (
    <header className="title-bar">
      <div className="title-bar__center">
        <button
          className="title-bar__brand"
          onClick={onOpenAbout}
          title="About Chickadee Chat"
          aria-label="About Chickadee Chat"
        >
          <Logo size={16} staticLogo className="title-bar__logo" />
          <span className="title-bar__wordmark">CHICKADEE CHAT</span>
        </button>
      </div>

      <div className="title-bar__spacer" />

      <div className="title-bar__right">
        {chatToggle}
        {soundboardToggle}
        {collapseBtn}
        <button className="icon-btn title-bar__action-btn" onClick={onOpenSettings} title="Settings" aria-label="Settings">
          <Settings size={14} />
        </button>
        <WindowControls showMaximize={!compact} />
      </div>
    </header>
  );
}
