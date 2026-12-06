import { useSetting } from '../../hooks/useSetting';
import { SettingsRow } from './SettingsRow';
import { SettingsCard, SettingsCardStack } from './SettingsCard';
import { SegmentedRow } from './SegmentedRow';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

export function NotificationsTab(): React.JSX.Element {
  // Read only to say what DND is doing right now; it is set from the profile popover or its key.
  const [status] = useSetting('status');
  const dnd = status === 'dnd';

  return (
    <>
      <SettingsCard id="section-notify-desktop">
        <span className="hint">Only shown while Chickadee is not focused.</span>

        <ToggleRow
          row={ROWS.notifyMentions}
        />
        <ToggleRow
          row={ROWS.notifyWhispers}
        />
        <ToggleRow
          row={ROWS.notifyTransfers}
        />
        <ToggleRow
          row={ROWS.notifySharedFolder}
        />
        <ToggleRow
          row={ROWS.presenceNotifyEnabled}
        />
        <ToggleRow
          row={ROWS.notifyMutedTalk}
        />
        <SegmentedRow
          row={ROWS.taskbarBadge}
          options={[
            { value: 'all', label: 'All messages' },
            { value: 'pings', label: 'Mentions & whispers' },
            { value: 'off', label: 'Off' },
          ]}
        />
      </SettingsCard>

      <SettingsCardStack>
        <SettingsCard>
          <SettingsRow
            row={ROWS.doNotDisturb}
            label={dnd ? 'Do Not Disturb is on' : undefined}
            hint={
              dnd
                ? 'Active. Silences desktop notifications and incoming sounds until turned off in your avatar menu or with the Do Not Disturb key. Mic cues and system alerts still play.'
                : undefined
            }
          />
        </SettingsCard>

        <SettingsCard id="section-notify-arrivals">
          <ToggleRow
            row={ROWS.presencePulseEnabled}
          />
          <ToggleRow
            row={ROWS.presenceTtsEnabled}
          />
        </SettingsCard>
      </SettingsCardStack>
    </>
  );
}
