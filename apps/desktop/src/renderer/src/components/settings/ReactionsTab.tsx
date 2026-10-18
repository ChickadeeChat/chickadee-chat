import { useSetting } from '../../hooks/useSetting';
import { EmojiListRows } from './EmojiListRows';
import { ToggleRow } from './ToggleRow';
import { SettingsCard } from './SettingsCard';
import { ROWS } from './settingsRows';

export function ReactionsTab(): React.JSX.Element {
  const [reactionsEnabled] = useSetting('reactionsEnabled');

  return (
    <>
      <SettingsCard title="General">
        <ToggleRow
          row={ROWS.reactionsEnabled}
        />

        <ToggleRow
          row={ROWS.reactionsButtonEnabled}
          disabled={!reactionsEnabled}
        />
      </SettingsCard>

      <SettingsCard title="Quick reactions">
        <EmojiListRows own="quickReactions" disabled={!reactionsEnabled} />
      </SettingsCard>
    </>
  );
}
