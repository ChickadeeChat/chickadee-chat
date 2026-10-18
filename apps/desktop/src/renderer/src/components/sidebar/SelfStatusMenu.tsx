import type { PresenceStatus } from '@chickadee/shared';
import { UserPen } from 'lucide-react';
import { useSetting } from '../../hooks/useSetting';
import { openModal } from '../../lib/modals';
import { ChevronMenu } from '../ChevronMenu';
import { CustomStatusEditor } from '../CustomStatusEditor';

const STATUS_OPTIONS: { value: PresenceStatus; label: string; hint?: string }[] = [
  { value: 'online', label: 'Online' },
  { value: 'away', label: 'Away' },
  { value: 'dnd', label: 'Do Not Disturb', hint: 'Silences desktop notifications and the sounds other people cause' },
  { value: 'invisible', label: 'Invisible', hint: 'You appear offline. You can still use everything.' },
];

interface SelfStatusMenuProps {
  anchorRect: DOMRect;
  onClose: () => void;
  /** Opened from the status line itself: the cursor goes straight into the field. */
  focusStatus?: boolean;
}

/**
 * The control bar's profile popover: presence dots, the custom-status editor and Edit profile.
 *
 * Built on the shared `ChevronMenu` rather than the hand-positioned dropdown it
 * replaced: that one hardcoded `bottom: 50px; left: 12px` against the sidebar
 * and had no Escape handling, neither of which survives a popover this tall.
 */
export function SelfStatusMenu({
  anchorRect,
  onClose,
  focusStatus,
}: SelfStatusMenuProps): React.JSX.Element {
  const [selfStatus, onChangeStatus] = useSetting('status');
  return (
    <ChevronMenu
      anchorRect={anchorRect}
      onClose={onClose}
      width={272}
      snapToControlBar
      className="self-status-menu menu-surface menu-surface--frosted"
    >
      {STATUS_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`menu-item${selfStatus === opt.value ? ' menu-item--active' : ''}`}
          title={opt.hint}
          onClick={() => {
            onChangeStatus(opt.value);
            onClose();
          }}
        >
          <span className={`presence-dot presence-dot--${opt.value}`} />
          <span>{opt.label}</span>
        </button>
      ))}

      <hr className="self-status-menu__divider" />

      <div className="status-editor__label">Custom status</div>
      <CustomStatusEditor autoFocus={focusStatus} />

      <hr className="self-status-menu__divider" />

      <button
        type="button"
        className="menu-item"
        onClick={() => {
          onClose();
          openModal({ kind: 'settings', tab: 'profile' });
        }}
      >
        <UserPen size={14} />
        <span>Edit profile</span>
      </button>
    </ChevronMenu>
  );
}
