import { useState } from 'react';
import { MessageSquare, ChevronsLeft, Info, Scale, CircleHelp, Settings } from 'lucide-react';
import { Logo } from './Logo';
import { WindowControls } from './WindowControls';
import { ChevronMenu } from './ChevronMenu';

/** A horizontal, non-slanted beamed sixteenth note icon. Avoids diagonal
 *  subpixel aliasing at small sizes (14px) on the title bar. */
function BeamedSixteenthNote({ size = 14, className }: { size?: number; className?: string }): React.JSX.Element {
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
    </svg>
  );
}

interface TitleBarProps {
  /** Master chat enable — off removes the toggle, matching the soundboard's. */
  chatToggleVisible: boolean;
  chatOpen: boolean;
  chatUnreadCount: number;
  onToggleChat: () => void;
  soundboardOpen: boolean;
  onToggleSoundboard: () => void;
  /** Caller ANDs the soundboard master enable + toggle-visibility settings into this one flag. */
  soundboardToggleVisible: boolean;
  /** When true, orders Soundboard before Chat to match the dock order. */
  soundboardFirst?: boolean;
  inRoom: boolean;
  compact: boolean;
  onToggleCompact: () => void;
  onOpenAbout: () => void;
  onOpenLegal: () => void;
  onOpenHelp: () => void;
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
  soundboardFirst = false,
  inRoom,
  compact,
  onToggleCompact,
  onOpenAbout,
  onOpenLegal,
  onOpenHelp,
  onOpenSettings,
}: TitleBarProps): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);

  const chatBadge = chatUnreadCount > 0 && (
    <span className="chat-badge">{chatUnreadCount > 99 ? '99+' : chatUnreadCount}</span>
  );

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
      className="icon-btn title-bar__collapse-btn"
      onClick={onToggleCompact}
      title={compact ? 'Expand' : 'Collapse to sidebar'}
      aria-label={compact ? 'Expand' : 'Collapse to sidebar'}
    >
      <ChevronsLeft
        size={14}
        className={`title-bar__collapse-icon${compact ? ' title-bar__collapse-icon--flipped' : ''}`}
      />
    </button>
  );

  const chatToggle =
    inRoom &&
    chatToggleVisible &&
    panelToggle('chat', MessageSquare, 'Chat', chatOpen, onToggleChat, chatBadge);
  const soundboardToggle =
    inRoom &&
    soundboardToggleVisible &&
    panelToggle('soundboard', BeamedSixteenthNote, 'Soundboard', soundboardOpen, onToggleSoundboard);

  return (
    <header className="title-bar">
      <div className="title-bar__center">
        <button
          className="title-bar__brand"
          onClick={(e) => {
            setMenuAnchor(e.currentTarget.getBoundingClientRect());
            setMenuOpen((v) => !v);
          }}
          title="Chickadee Chat menu"
          aria-label="Chickadee Chat menu"
        >
          <Logo size={16} staticLogo className="title-bar__logo" />
          <span className="title-bar__wordmark">CHICKADEE CHAT</span>
        </button>
        {menuOpen && menuAnchor && (
          <ChevronMenu
            anchorRect={menuAnchor}
            onClose={() => setMenuOpen(false)}
            placement="below"
            width={200}
            className="brand-menu menu-surface"
          >
            <button className="menu-item" onClick={() => { onOpenAbout(); setMenuOpen(false); }}>
              <Info size={16} />
              <span>About</span>
            </button>
            <button className="menu-item" onClick={() => { onOpenLegal(); setMenuOpen(false); }}>
              <Scale size={16} />
              <span>Legal Information</span>
            </button>
            <button className="menu-item" onClick={() => { onOpenHelp(); setMenuOpen(false); }}>
              <CircleHelp size={16} />
              <span>Help</span>
            </button>
            <hr className="brand-menu__divider" />
            <button className="menu-item" onClick={() => { onOpenSettings(); setMenuOpen(false); }}>
              <Settings size={16} />
              <span>Settings</span>
            </button>
          </ChevronMenu>
        )}
      </div>

      <div className="title-bar__spacer" />

      <div className="title-bar__right">
        {/* Ordered to match the docked panels — the caller resolves that from
            both panel positions plus the swap setting (`orderPanels`), which is
            not the swap setting alone: with the panels on opposite sides the
            sides decide the order and the swap is inert. */}
        {soundboardFirst ? (
          <>
            {soundboardToggle}
            {chatToggle}
          </>
        ) : (
          <>
            {chatToggle}
            {soundboardToggle}
          </>
        )}
        {collapseBtn}
        <WindowControls showMaximize={!compact} />
      </div>
    </header>
  );
}
