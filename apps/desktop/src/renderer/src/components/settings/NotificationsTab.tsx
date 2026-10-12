import { useSetting } from '../../hooks/useSetting';
import { SettingsRow } from './SettingsRow';
import { SettingsCard, SettingsCardStack } from './SettingsCard';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

export function NotificationsTab(): React.JSX.Element {
  const [notifyMentions, onChangeNotifyMentions] = useSetting('notifyMentions');
  const [notifyWhispers, onChangeNotifyWhispers] = useSetting('notifyWhispers');
  const [notifyTransfers, onChangeNotifyTransfers] = useSetting('notifyTransfers');
  const [notifySharedFolder, onChangeNotifySharedFolder] = useSetting('notifySharedFolder');
  const [presenceNotifyEnabled, onChangePresenceNotifyEnabled] = useSetting('presenceNotifyEnabled');
  const [badgeNotificationsEnabled, onChangeBadgeNotificationsEnabled] = useSetting('badgeNotificationsEnabled');
  const [presencePulseEnabled, onChangePresencePulseEnabled] = useSetting('presencePulseEnabled');
  const [presenceTtsEnabled, onChangePresenceTtsEnabled] = useSetting('presenceTtsEnabled');
  // Read only to say what DND is doing right now; it is set from the avatar popover.
  const [status] = useSetting('status');
  const dnd = status === 'dnd';

  return (
    <>
      <SettingsCard id="section-notify-desktop">
        <span className="hint">Only shown while Chickadee is not focused.</span>

        <ToggleRow
          row={ROWS.notifyMentions}
          value={notifyMentions}
          onChange={onChangeNotifyMentions}
        />
        <ToggleRow
          row={ROWS.notifyWhispers}
          value={notifyWhispers}
          onChange={onChangeNotifyWhispers}
        />
        <ToggleRow
          row={ROWS.notifyTransfers}
          value={notifyTransfers}
          onChange={onChangeNotifyTransfers}
        />
        <ToggleRow
          row={ROWS.notifySharedFolder}
          value={notifySharedFolder}
          onChange={onChangeNotifySharedFolder}
        />
        <ToggleRow
          row={ROWS.presenceNotifyEnabled}
          value={presenceNotifyEnabled}
          onChange={onChangePresenceNotifyEnabled}
        />
        <ToggleRow
          row={ROWS.badgeNotificationsEnabled}
          value={badgeNotificationsEnabled}
          onChange={onChangeBadgeNotificationsEnabled}
        />
      </SettingsCard>

      <SettingsCardStack>
        <SettingsCard>
          <SettingsRow
            row={ROWS.doNotDisturb}
            label={dnd ? 'Do Not Disturb is on' : undefined}
            hint={
              dnd
                ? 'Active. Silences desktop notifications and incoming sounds until turned off in your avatar menu. Mic cues and system alerts still play.'
                : undefined
            }
          />
        </SettingsCard>

        <SettingsCard id="section-notify-arrivals">
          <ToggleRow
            row={ROWS.presencePulseEnabled}
            value={presencePulseEnabled}
            onChange={onChangePresencePulseEnabled}
          />
          <ToggleRow
            row={ROWS.presenceTtsEnabled}
            value={presenceTtsEnabled}
            onChange={onChangePresenceTtsEnabled}
          />
        </SettingsCard>
      </SettingsCardStack>
    </>
  );
}
