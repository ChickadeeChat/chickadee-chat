import { useState } from 'react';
import { X, Plus } from 'lucide-react';
import { EmojiPickerPopover } from '../EmojiPickerPopover';

/**
 * Editable emoji chip list used by the Chat settings tab (Favorites + Quick
 * Reactions). Clicking the '+' button opens the full EmojiPickerPopover to
 * select/toggle emojis without closing, letting users pick multiple at once;
 * each chip removes on click of its X.
 */
export function EmojiListManager({
  emojis,
  onChange,
  max,
  hint,
  placement = 'left',
}: {
  emojis: string[];
  onChange: (emojis: string[]) => void;
  max: number;
  hint?: string;
  placement?: 'above' | 'below' | 'left';
}): React.JSX.Element {
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null);

  const handleToggleEmoji = (picked: string): void => {
    if (emojis.includes(picked)) {
      onChange(emojis.filter((e) => e !== picked));
    } else if (emojis.length < max) {
      onChange([...emojis, picked]);
    }
  };

  const handleRemove = (index: number): void => {
    const next = [...emojis];
    next.splice(index, 1);
    onChange(next);
  };

  return (
    <div className="emoji-manager">
      <div className="emoji-manager__list">
        {emojis.map((emoji, idx) => (
          <div key={`${emoji}-${idx}`} className="emoji-manager__item">
            <span>{emoji}</span>
            <button
              type="button"
              onClick={() => handleRemove(idx)}
              aria-label={`Remove ${emoji}`}
              className="emoji-manager__remove"
            >
              <X size={12} />
            </button>
          </div>
        ))}
        {emojis.length < max && (
          <button
            type="button"
            className="emoji-manager__add-btn"
            onClick={(e) => setPickerAnchor(e.currentTarget.getBoundingClientRect())}
            title="Add emoji"
            aria-label="Add emoji"
          >
            <Plus size={14} className="emoji-manager__add-icon" />
          </button>
        )}
      </div>
      <div className="hint">
        {hint ?? `Pick up to ${max} emojis pinned to the top of your emoji picker.`}
      </div>

      {pickerAnchor && (
        <EmojiPickerPopover
          anchorRect={pickerAnchor}
          placement={placement}
          selectedEmojis={emojis}
          onSelectEmoji={handleToggleEmoji}
          onClose={() => setPickerAnchor(null)}
        />
      )}
    </div>
  );
}
