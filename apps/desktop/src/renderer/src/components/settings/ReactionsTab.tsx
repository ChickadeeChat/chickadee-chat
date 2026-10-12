import { useSetting } from '../../hooks/useSetting';
import { EmojiListManager } from './EmojiListManager';
import { SettingsRow } from './SettingsRow';
import { ToggleRow } from './ToggleRow';
import { SettingsCard } from './SettingsCard';
import { ROWS } from './settingsRows';

export function ReactionsTab(): React.JSX.Element {
  const [reactionsEnabled] = useSetting('reactionsEnabled');
  const [quickReactions, setQuickReactions] = useSetting('quickReactions');
  const [reactionsUseFavorites] = useSetting('reactionsUseFavorites');

  return (
    <>
      <SettingsCard title="Reactions">
        <ToggleRow
          row={ROWS.reactionsEnabled}
        />

        <ToggleRow
          row={ROWS.reactionsButtonEnabled}
          disabled={!reactionsEnabled}
        />

        <ToggleRow
          row={ROWS.reactionsUseFavorites}
          disabled={!reactionsEnabled}
        />
      </SettingsCard>

      <SettingsCard title="Quick reactions">
        <SettingsRow
          row={ROWS.quickReactions}
          hint={reactionsUseFavorites ? 'Currently syncing with Chat Favorites (configured in Settings → Chat).' : undefined}
          disabled={!reactionsEnabled || reactionsUseFavorites}
        >
          <EmojiListManager
            emojis={quickReactions}
            onChange={setQuickReactions}
            max={24}
            hint="Pick up to 24 quick reaction emojis."
          />
        </SettingsRow>
      </SettingsCard>
    </>
  );
}
