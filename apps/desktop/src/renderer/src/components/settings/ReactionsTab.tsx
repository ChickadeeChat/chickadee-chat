import { useSetting } from '../../hooks/useSetting';
import { EmojiListManager } from './EmojiListManager';
import { SettingsRow } from './SettingsRow';
import { ToggleRow } from './ToggleRow';

export function ReactionsTab(): React.JSX.Element {
  const [reactionsButtonEnabled, onChangeReactionsButtonEnabled] = useSetting('reactionsButtonEnabled');
  const [reactionsEnabled, onChangeReactionsEnabled] = useSetting('reactionsEnabled');
  const [quickReactions, setQuickReactions] = useSetting('quickReactions');
  const [reactionsUseFavorites, setReactionsUseFavorites] = useSetting('reactionsUseFavorites');

  return (
    <>
      <ToggleRow
        label="Enable reactions"
        hint="See floating emoji reactions from others and send your own."
        value={reactionsEnabled}
        onChange={onChangeReactionsEnabled}
      />

      <ToggleRow
        label="Show React button"
        hint="Show the React button in the control bar. Turn off if you'd rather not send reactions yourself but still want to see others'."
        value={reactionsButtonEnabled}
        onChange={onChangeReactionsButtonEnabled}
        disabled={!reactionsEnabled}
      />

      <ToggleRow
        label="Use Chat Favorites"
        hint="Use your Chat Favorite Emojis for quick reactions instead of a separate reaction list."
        value={reactionsUseFavorites}
        onChange={setReactionsUseFavorites}
        disabled={!reactionsEnabled}
      />

      <SettingsRow
        label="Quick Reactions"
        hint={
          reactionsUseFavorites
            ? 'Currently syncing with Chat Favorites (configured in Settings → Chat).'
            : 'Up to 24 emojis shown in the quick reaction popover.'
        }
      >
        <div style={{ opacity: reactionsUseFavorites ? 0.45 : 1, pointerEvents: reactionsUseFavorites ? 'none' : 'auto' }}>
          <EmojiListManager
            emojis={quickReactions}
            onChange={setQuickReactions}
            max={24}
            hint="Pick up to 24 quick reaction emojis."
          />
        </div>
      </SettingsRow>
    </>
  );
}
