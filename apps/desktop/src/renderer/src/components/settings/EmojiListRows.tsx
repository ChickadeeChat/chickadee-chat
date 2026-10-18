import { useSetting } from '../../hooks/useSetting';
import { emojiListKey, type EmojiListKey } from '../../lib/reactions';
import { EmojiListManager } from './EmojiListManager';
import { SegmentedRow } from './SegmentedRow';
import { SettingsRow } from './SettingsRow';
import { ROWS } from './settingsRows';

/** The shared-list choice above one feature's emoji list, which edits the shared list while one is chosen. */
export function EmojiListRows({ own, disabled }: { own: EmojiListKey; disabled?: boolean }): React.JSX.Element {
  const [sharedEmojis] = useSetting('sharedEmojis');
  const [emojis, setEmojis] = useSetting(emojiListKey(own, sharedEmojis));
  const [row, other] = own === 'customEmojis' ? [ROWS.customEmojis, ROWS.quickReactions] : [ROWS.quickReactions, ROWS.customEmojis];
  return (
    <>
      <SegmentedRow
        row={ROWS.sharedEmojis}
        disabled={disabled}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'customEmojis', label: 'Favorites' },
          { value: 'quickReactions', label: 'Reactions' },
        ]}
      />
      <SettingsRow
        row={row}
        hint={sharedEmojis === 'off' ? undefined : `Shared with ${other.label}.`}
        disabled={disabled}
      >
        <EmojiListManager emojis={emojis} onChange={setEmojis} max={24} />
      </SettingsRow>
    </>
  );
}
