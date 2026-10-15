import { useState } from 'react';
import { Smile, X } from 'lucide-react';
import { MAX_CUSTOM_STATUS_LEN, graphemes, sanitizeCustomStatus } from '@chickadee/shared';
import { applyCustomStatus, useOwnCustomStatus } from '../hooks/useCustomStatus';
import { useDraft } from '../hooks/useDraft';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { SegmentedGroup } from './SegmentedGroup';
import {
  EXPIRY_CHOICES,
  EXPIRY_LABELS,
  formatStatusExpiry,
  nearestExpiryChoice,
  resolveExpiryTimestamp,
  type ExpiryChoice,
} from '../lib/customStatus';

// Not clampGraphemes: it trims and collapses whitespace, which would eat a space as it is typed.
function clampStatusText(val: string): string {
  const glyphs = graphemes(val);
  return glyphs.length > MAX_CUSTOM_STATUS_LEN ? glyphs.slice(0, MAX_CUSTOM_STATUS_LEN).join('') : val;
}

/**
 * The one custom-status editor, shared by the sidebar avatar popover and
 * Settings → My profile. One value, two entry points — the same shape the app
 * already uses for `customSignalingUrl`, and what keeps the two from drifting.
 */
interface StatusEditorParts {
  field: React.ReactNode;
  expiry: React.ReactNode;
}

/** `children` lays the parts out itself (Settings spreads them across its profile card); without it they stack. */
export function CustomStatusEditor({
  children,
}: { children?: (parts: StatusEditorParts) => React.ReactNode } = {}): React.JSX.Element {
  const { customStatus: status, customStatusExpiresAt: expiresAt } = useOwnCustomStatus();
  const emoji = status?.emoji ?? '';
  const [expiry, setExpiry] = useState<ExpiryChoice>(() => nearestExpiryChoice(expiresAt, Date.now()));
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);

  const countdown = formatStatusExpiry(expiresAt, Date.now());

  /**
   * Takes an object, not positional args: `emoji` and `text` are both strings,
   * so a mis-ordered call would type-check cleanly and silently put the text
   * where the emoji goes. (Same hazard `JoinParams` documents in useSignaling.)
   */
  function commit(next: { emoji: string; text: string; expiry: ExpiryChoice }): void {
    const safe = sanitizeCustomStatus({ emoji: next.emoji, text: next.text });
    applyCustomStatus(safe, safe ? resolveExpiryTimestamp(next.expiry, Date.now()) : null);
  }

  const draft = useDraft(status?.text ?? '', (next) => commit({ emoji, text: next, expiry }), {
    allowEmpty: true,
    format: clampStatusText,
  });

  const field = (
    <div className="status-editor__field">
      <button
        type="button"
        className="status-editor__emoji"
        title={emoji ? 'Change status emoji' : 'Add a status emoji'}
        aria-label={emoji ? 'Change status emoji' : 'Add a status emoji'}
        onClick={(e) => setPickerAnchor(e.currentTarget.getBoundingClientRect())}
      >
        {emoji || <Smile size={16} />}
      </button>
      <input
        className="input status-editor__input"
        {...draft.inputProps}
        placeholder="What's up?"
        aria-label="Custom status"
      />
      {(status || draft.inputProps.value) && (
        <button
          type="button"
          className="icon-btn icon-btn--sm status-editor__clear"
          title="Clear status"
          aria-label="Clear status"
          onClick={() => applyCustomStatus(null, null)}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );

  const expiryGroup = (
    <div className="status-editor__group">
      <div className="status-editor__label">
        Clear custom status after
        {countdown && <span className="status-editor__countdown">{countdown} left</span>}
      </div>
      <SegmentedGroup<ExpiryChoice>
        value={expiry}
        onChange={(next) => {
          setExpiry(next);
          // Only re-apply if there's something to expire; otherwise this is
          // just arming the choice for whatever gets typed next.
          if (status) commit({ emoji: status.emoji, text: status.text, expiry: next });
        }}
        options={EXPIRY_CHOICES.map((c) => ({ value: c, label: EXPIRY_LABELS[c] }))}
      />
    </div>
  );

  const picker = pickerAnchor && (
    <EmojiPickerPopover
      anchorRect={pickerAnchor}
      onSelectEmoji={(picked) => {
        setPickerAnchor(null);
        commit({ emoji: picked, text: status?.text ?? '', expiry });
      }}
      onClose={() => setPickerAnchor(null)}
    />
  );

  if (children) {
    return (
      <>
        {children({ field, expiry: expiryGroup })}
        {picker}
      </>
    );
  }
  return (
    <div className="status-editor">
      {field}
      {expiryGroup}
      {picker}
    </div>
  );
}
