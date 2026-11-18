import { useState } from 'react';
import { MessageCircleText, ChevronsLeft, Settings, Info, CircleHelp, RefreshCw, Bug, ArrowBigDown } from 'lucide-react';
import { PANEL_LABEL } from '@chickadee/shared';
import { panelScreenOrder, panelState, type PanelState } from '../lib/bentoLayout';
import { togglePanel } from '../lib/panelLayout';
import { useSoundboardSilenced } from '../lib/soundboardPlayer';
import { openModal } from '../lib/modals';
import { ContextMenu } from './ContextMenu';
import { BeamedNote, BeamedNoteOff } from './featureIcons';
import { Logo } from './Logo';
import { UnreadBadge } from './UnreadBadge';
import { WindowControls } from './WindowControls';
import { ROWS } from './settings/settingsRows';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { useSetting } from '../hooks/useSetting';

interface TitleBarProps {
  chatUnreadCount: number;
  compact: boolean;
  onToggleCompact: () => void;
  onCheckForUpdates: () => void;
  /** An update whose card was dismissed, or null. */
  pendingUpdate: 'available' | 'downloaded' | null;
  onShowUpdate: () => void;
}

export function TitleBar({
  chatUnreadCount,
  compact,
  onToggleCompact,
  onCheckForUpdates,
  pendingUpdate,
  onShowUpdate,
}: TitleBarProps): React.JSX.Element {
  const [sidebarSide] = useSetting('sidebarSide');
  const [panelLayout] = useSetting('panelLayout');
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
      soundboardSilenced ? BeamedNoteOff : BeamedNote,
      PANEL_LABEL.soundboard,
      soundboardState,
      () => togglePanel('soundboard'),
    );

  const toggleOf = { chat: chatToggle, soundboard: soundboardToggle };
  const toggles = <>{panelScreenOrder(panelLayout, sidebarRight).map((p) => toggleOf[p])}</>;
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
        {pendingUpdate && (
          <button
            className="icon-btn title-bar__action-btn title-bar__update-btn"
            onClick={onShowUpdate}
            title={pendingUpdate === 'downloaded' ? 'Update ready' : 'Update available'}
            aria-label={pendingUpdate === 'downloaded' ? 'Update ready' : 'Update available'}
          >
            <ArrowBigDown size={18} />
          </button>
        )}
        <WindowControls showMaximize={!compact} />
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <button className="menu-item" onClick={pick(() => openModal({ kind: 'settings', tab: 'profile' }))}>
            <Settings size={14} />
            Settings
            <span className="menu-item__shortcut">{ROWS.shortcutSettings.shortcut}</span>
          </button>
          <hr className="menu-divider" />
          <button className="menu-item" onClick={pick(() => openModal({ kind: 'about', tab: 'about' }))}>
            <Info size={14} />
            About
          </button>
          <button className="menu-item" onClick={pick(() => openModal({ kind: 'about', tab: 'help' }))}>
            <CircleHelp size={14} />
            Help
          </button>
          <button className="menu-item" onClick={pick(() => openModal({ kind: 'report' }))}>
            <Bug size={14} />
            Report a problem…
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
