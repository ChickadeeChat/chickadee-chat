import { useState } from 'react';
import { Settings, Mic, MicOff, Headphones, HeadphoneOff, PhoneOff, FolderOpen } from 'lucide-react';
import { AvatarBadge } from '../AvatarBadge';
import { RoleStar } from '../RoleStar';
import { SelfStatusMenu } from './SelfStatusMenu';
import { INPUT_MODE_ICONS } from '../../lib/inputModeIcons';
import { useTransmitting } from '../../hooks/useTransmitting';
import { useOwnCustomStatus } from '../../hooks/useCustomStatus';
import { useSelfColor } from '../../hooks/useProfileSync';
import { useSetting } from '../../hooks/useSetting';
import { useShareHost } from '../../hooks/useSharedFolderHost';
import { cycleInputMode } from '../../hooks/useVoiceGate';
import { formatStatusExpiry, formatStatusLine } from '../../lib/customStatus';
import { shareLabel } from '../../lib/sharedFolderPolicy';

interface SidebarSelfProps {
  online: boolean;
  onOpenSettings: () => void;
  micEnabled: boolean;
  hasMic: boolean;
  onToggleMic: () => void;
  deafened: boolean;
  onToggleDeafen: () => void;
  inRoom: boolean;
  onLeaveRoom: () => void;
  /** Whether the local user is the Space Owner (renders the gold crown beside their name). */
  isOwner?: boolean;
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
  online,
  onOpenSettings,
  micEnabled,
  hasMic,
  onToggleMic,
  deafened,
  onToggleDeafen,
  inRoom,
  onLeaveRoom,
  isOwner = false,
}: SidebarSelfProps): React.JSX.Element {
  // Who can browse this client's shared folder here; absent while nobody can.
  const sharingLabel = useShareHost(shareLabel);
  const [selfName] = useSetting('displayName');
  const selfInitial = selfName.trim().charAt(0).toUpperCase() || 'Y';
  const selfColor = useSelfColor();
  const [selfAvatarUrl] = useSetting('avatarDataUrl');
  const [selfStatus] = useSetting('status');
  const { customStatus, customStatusExpiresAt } = useOwnCustomStatus();
  // The compact dock hides the Control Bar, so these controls stand in for it.
  const [compact] = useSetting('compactMode');
  const [inputMode] = useSetting('inputMode');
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
            <InputModeMiniButton inputMode={inputMode} onCycle={cycleInputMode} />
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
        />
      )}
    </div>
  );
}
