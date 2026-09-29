import { useState } from 'react';
import { Settings, Mic, MicOff, Headphones, HeadphoneOff, PhoneOff, FolderOpen } from 'lucide-react';
import type { CustomStatus, PresenceStatus } from '@chickadee/shared';
import { AvatarBadge } from '../AvatarBadge';
import { RoleStar } from '../RoleStar';
import { SelfStatusMenu } from './SelfStatusMenu';
import { INPUT_MODE_ICONS } from '../../lib/inputModeIcons';
import { useTransmitting } from '../../hooks/useTransmitting';
import { formatStatusExpiry, formatStatusLine } from '../../lib/customStatus';

interface SidebarSelfProps {
  selfName: string;
  selfInitial: string;
  selfColor: string;
  selfAvatarUrl?: string | null;
  online: boolean;
  selfStatus: PresenceStatus;
  onChangeStatus: (status: PresenceStatus) => void;
  /** This client's custom status line, or null when none is set. */
  customStatus: CustomStatus | null;
  /** When the custom status auto-clears (epoch ms), or null. Local-only — peers never see it. */
  customStatusExpiresAt: number | null;
  recentStatuses: CustomStatus[];
  onRemoveRecentStatus: (status: CustomStatus) => void;
  onApplyCustomStatus: (status: CustomStatus | null, expiresAt: number | null) => void;
  onOpenSettings: () => void;
  /** Compact (sidebar-only dock) mode — the main Control Bar is hidden. */
  compact: boolean;
  micEnabled: boolean;
  hasMic: boolean;
  onToggleMic: () => void;
  deafened: boolean;
  onToggleDeafen: () => void;
  inputMode: 'voice' | 'ptt';
  onCycleInputMode: () => void;
  inRoom: boolean;
  onLeaveRoom: () => void;
  /** Whether the local user is the Space Owner (renders the gold crown beside their name). */
  isOwner?: boolean;
  /** Who can browse this client's shared folder here; absent while nobody can. */
  sharingLabel?: string;
}

/** Pulses while we transmit: the one part of the footer our own speaking edge re-renders. */
function InputModeMiniButton({ inputMode, onCycle }: { inputMode: 'voice' | 'ptt'; onCycle: () => void }): React.JSX.Element {
  const transmitting = useTransmitting();
  const Icon = INPUT_MODE_ICONS[inputMode];
  return (
    <button
      className={`self__mini-btn${transmitting ? ' self__mini-btn--speaking' : ''}`}
      onClick={onCycle}
      title={inputMode === 'ptt' ? 'Push-Talk' : 'Voice'}
      aria-label="Cycle input mode"
    >
      <Icon size={14} />
    </button>
  );
}

/** Sidebar footer: self avatar + presence dot, name, custom status, settings cog. */
export function SidebarSelf({
  selfName,
  selfInitial,
  selfColor,
  selfAvatarUrl,
  online,
  selfStatus,
  onChangeStatus,
  customStatus,
  customStatusExpiresAt,
  recentStatuses,
  onRemoveRecentStatus,
  onApplyCustomStatus,
  onOpenSettings,
  compact,
  micEnabled,
  hasMic,
  onToggleMic,
  deafened,
  onToggleDeafen,
  inputMode,
  onCycleInputMode,
  inRoom,
  onLeaveRoom,
  isOwner = false,
  sharingLabel,
}: SidebarSelfProps): React.JSX.Element {
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);
  // The 2x2 grid stands in for the Control Bar wherever there isn't one: the
  // compact dock hides it, and out of a room there is none — where the mic
  // button also can't be gated on `hasMic`, since the mesh is torn down and the
  // mute intent only reaches the track when the stream is acquired at join.
  const showControls = compact || !inRoom;

  const statusLine = formatStatusLine(customStatus?.emoji ?? '', customStatus?.text ?? '');
  // Only the local user sees the countdown: the deadline is a client-only
  // timestamp, so no peer could render it even if we wanted them to.
  const countdown = formatStatusExpiry(customStatusExpiresAt, Date.now());

  return (
    <div className="sidebar__self">
      <button
        className="sidebar__self-avatar-btn"
        onClick={(e) => {
          // Read the rect SYNCHRONOUSLY here, never inside the updater below:
          // React resets `currentTarget` to null once the handler returns, and
          // a functional updater runs after that — so reading it there throws.
          const rect = e.currentTarget.getBoundingClientRect();
          setMenuAnchor((prev) => (prev ? null : rect));
        }}
        aria-label="Change status"
        title={statusLine ? `${selfName || 'You'}\n${statusLine}` : selfName || 'You'}
      >
        <AvatarBadge
          avatarUrl={selfAvatarUrl}
          name={selfName}
          initial={selfInitial}
          color={selfColor}
          status={online ? selfStatus : 'offline'}
        />
      </button>
      <div className="self__meta">
        <div
          className="self__name"
          style={{ '--user-accent': selfColor } as React.CSSProperties}
          title={selfName || 'You'}
        >
          <span className="self__name-text">{selfName || 'You'}</span>
          {isOwner && <RoleStar role="owner" />}
          {sharingLabel && (
            <span className="self__sharing" title={sharingLabel} role="img" aria-label={sharingLabel}>
              <FolderOpen size={12} />
            </span>
          )}
        </div>
        {statusLine && (
          <div className="self__status" title={statusLine}>
            {statusLine}
            {countdown && <span className="self__status-expiry">{countdown}</span>}
          </div>
        )}
      </div>
      {showControls ? (
        <div className="self__controls">
          <div className="self__mini-grid">
            <button
              className={`self__mini-btn${micEnabled ? '' : ' self__mini-btn--active'}`}
              onClick={onToggleMic}
              disabled={inRoom && !hasMic}
              title={micEnabled ? 'Mute' : 'Unmute'}
              aria-label={micEnabled ? 'Mute' : 'Unmute'}
            >
              {micEnabled ? <Mic size={14} /> : <MicOff size={14} />}
            </button>
            <button
              className={`self__mini-btn${deafened ? ' self__mini-btn--active' : ''}`}
              onClick={onToggleDeafen}
              title={deafened ? 'Undeafen' : 'Deafen'}
              aria-label={deafened ? 'Undeafen' : 'Deafen'}
            >
              {deafened ? <HeadphoneOff size={14} /> : <Headphones size={14} />}
            </button>
            <InputModeMiniButton inputMode={inputMode} onCycle={onCycleInputMode} />
            <button className="self__mini-btn" onClick={onOpenSettings} aria-label="Settings">
              <Settings size={14} />
            </button>
          </div>
          {inRoom && (
            <button
              className="self__leave-btn"
              onClick={onLeaveRoom}
              title="Leave room"
              aria-label="Leave room"
            >
              <PhoneOff size={16} />
            </button>
          )}
        </div>
      ) : (
        <button className="self__settings" onClick={onOpenSettings} aria-label="Settings">
          <Settings size={18} />
        </button>
      )}

      {menuAnchor && (
        <SelfStatusMenu
          anchorRect={menuAnchor}
          onClose={() => setMenuAnchor(null)}
          selfStatus={selfStatus}
          onChangeStatus={onChangeStatus}
          customStatus={customStatus}
          customStatusExpiresAt={customStatusExpiresAt}
          recentStatuses={recentStatuses}
          onRemoveRecentStatus={onRemoveRecentStatus}
          onApplyCustomStatus={onApplyCustomStatus}
        />
      )}
    </div>
  );
}
