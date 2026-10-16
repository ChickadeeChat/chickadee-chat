import type { PresenceStatus } from '@chickadee/shared';
import { useSetting } from '../../hooks/useSetting';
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
}

/**
 * The sidebar avatar popover: presence dot plus the custom-status editor.
 *
 * Built on the shared `ChevronMenu` rather than the hand-positioned dropdown it
 * replaced — that one hardcoded `bottom: 50px; left: 12px` against the sidebar
 * and had no Escape handling, neither of which survives a popover this tall.
 */
export function SelfStatusMenu({
  anchorRect,
  onClose,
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
      <CustomStatusEditor />
    </ChevronMenu>
  );
}
