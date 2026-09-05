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
        hint="Show the React button in the control bar."
        value={reactionsButtonEnabled}
        onChange={onChangeReactionsButtonEnabled}
        disabled={!reactionsEnabled}
      />

      <ToggleRow
        label="Use Chat Favorites"
        hint="Use Chat Favorite Emojis for quick reactions."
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
        disabled={!reactionsEnabled || reactionsUseFavorites}
      >
        <EmojiListManager
          emojis={quickReactions}
          onChange={setQuickReactions}
          max={24}
          hint="Pick up to 24 quick reaction emojis."
        />
      </SettingsRow>
    </>
  );
}
