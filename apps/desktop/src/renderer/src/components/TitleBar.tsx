import { useState } from 'react';
import { MessageCircleText, ChevronsLeft, Settings, Info, CircleHelp, RefreshCw } from 'lucide-react';
import { PANEL_LABEL } from '@chickadee/shared';
import { panelState, type PanelState } from '../lib/bentoLayout';
import { togglePanel } from '../lib/panelLayout';
import { useSoundboardSilenced } from '../lib/soundboardPlayer';
import { openModal } from '../lib/modals';
import { ContextMenu } from './ContextMenu';
import { Logo } from './Logo';
import { UnreadBadge } from './UnreadBadge';
import { WindowControls } from './WindowControls';
import { ROWS } from './settings/settingsRows';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { useSetting } from '../hooks/useSetting';

/** A horizontal, non-slanted beamed sixteenth note icon. Avoids diagonal
 *  subpixel aliasing at small sizes (18px) on the title bar. */
function BeamedSixteenthNote({
  size = 18,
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
  chatUnreadCount: number;
  compact: boolean;
  onToggleCompact: () => void;
  onCheckForUpdates: () => void;
}

export function TitleBar({
  chatUnreadCount,
  compact,
  onToggleCompact,
  onCheckForUpdates,
}: TitleBarProps): React.JSX.Element {
  const [sidebarSide] = useSetting('sidebarSide');
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const sidebarRight = sidebarSide === 'right';
  const soundboardSilenced = useSoundboardSilenced();
  // The key still opens the soundboard with its button hidden, so the button's own switch is read here, not folded into `available`.
  const [soundboardButtonEnabled] = useSetting('soundboardButtonEnabled');
  const available = usePanelLayout((layout) => layout.available);
  const chatState = usePanelLayout((layout) => panelState(layout.columns, 'chat'));
  const soundboardState = usePanelLayout((layout) => panelState(layout.columns, 'soundboard'));
  const chatBadge = <UnreadBadge count={chatUnreadCount} />;

  /** A side-panel toggle. Icon-only in both modes: the title bar is a drag
   *  region with the wordmark centred in it, and two labelled pills crowded that
   *  centre off-balance as soon as the second panel existed. */
  function panelToggle(
    key: string,
    Icon: React.ComponentType<{ size?: number; className?: string }>,
    label: string,
    state: PanelState,
    onToggle: () => void,
    badge?: React.ReactNode,
  ): React.JSX.Element {
    const action = state === 'shown' ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`;
    return (
      <button
        key={key}
        className={`icon-btn title-bar__toggle-btn${state === 'shown' ? ' title-bar__toggle-btn--active' : state === 'behind' ? ' title-bar__toggle-btn--behind' : ''}`}
        onClick={onToggle}
        title={action}
        aria-label={action}
      >
        <Icon size={18} />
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
        size={18}
        className={`title-bar__collapse-icon${compact !== sidebarRight ? ' title-bar__collapse-icon--flipped' : ''}`}
      />
    </button>
  );

  const chatToggle =
    available.chat &&
    panelToggle('chat', MessageCircleText, PANEL_LABEL.chat, chatState, () => togglePanel('chat'), chatBadge);
  const soundboardToggle =
    available.soundboard &&
    soundboardButtonEnabled &&
    panelToggle(
      'soundboard',
      soundboardSilenced ? BeamedSixteenthNoteOff : BeamedSixteenthNote,
      PANEL_LABEL.soundboard,
      soundboardState,
      () => togglePanel('soundboard'),
    );

  const toggles = (
    <>
      {chatToggle}
      {soundboardToggle}
    </>
  );
  const pick = (action: () => void) => () => {
    setMenu(null);
    action();
  };

  // Collapse sits at the sidebar's end, the edge the window keeps fixed on a collapse or expand.
  return (
    <header className="title-bar">
      <div className="title-bar__left">
        <button
          className="title-bar__brand"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 4 });
          }}
          title="Chickadee Chat"
          aria-label="Chickadee Chat menu"
          aria-haspopup="menu"
          aria-expanded={menu != null}
        >
          <Logo size={16} staticLogo className="title-bar__logo" />
        </button>
        {sidebarRight ? toggles : collapseBtn}
      </div>

      <div className="title-bar__center">
        <span className="title-bar__wordmark">CHICKADEE CHAT</span>
      </div>

      <div className="title-bar__spacer" />

      <div className="title-bar__right">
        {sidebarRight ? collapseBtn : toggles}
        <WindowControls showMaximize={!compact} />
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <button className="menu-item" onClick={pick(() => openModal({ kind: 'settings', tab: 'profile' }))}>
            <Settings size={14} />
            Settings
            <span className="menu-item__shortcut">{ROWS.shortcutSettings.shortcut}</span>
          </button>
          <hr className="ctx-menu__divider" />
          <button className="menu-item" onClick={pick(() => openModal({ kind: 'about', tab: 'about' }))}>
            <Info size={14} />
            About
          </button>
          <button className="menu-item" onClick={pick(() => openModal({ kind: 'about', tab: 'help' }))}>
            <CircleHelp size={14} />
            Help
          </button>
          <button
            className="menu-item"
            onClick={pick(() => {
              // The result line lives in About.
              openModal({ kind: 'about', tab: 'about' });
              onCheckForUpdates();
            })}
          >
            <RefreshCw size={14} />
            Check for updates
          </button>
        </ContextMenu>
      )}
    </header>
  );
}
