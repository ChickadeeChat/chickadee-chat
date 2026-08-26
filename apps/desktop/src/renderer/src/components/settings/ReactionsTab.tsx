import { usePersistedState } from '../../hooks/usePersistedState';
import { store } from '../../lib/settings';
import { EmojiListManager } from './EmojiListManager';
import { SettingsRow } from './SettingsRow';
import { ToggleRow } from './ToggleRow';
import type { SettingsModalProps } from './types';

type ReactionsTabProps = Pick<
  SettingsModalProps,
  'reactionsEnabled' | 'onChangeReactionsEnabled' | 'reactionsButtonEnabled' | 'onChangeReactionsButtonEnabled'
>;

export function ReactionsTab({
  reactionsEnabled,
  onChangeReactionsEnabled,
  reactionsButtonEnabled,
  onChangeReactionsButtonEnabled,
}: ReactionsTabProps): React.JSX.Element {
  const [quickReactions, setQuickReactions] = usePersistedState(store.getQuickReactions, store.setQuickReactions);
  const [reactionsUseFavorites, setReactionsUseFavorites] = usePersistedState(
    store.getReactionsUseFavorites,
    store.setReactionsUseFavorites,
  );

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
