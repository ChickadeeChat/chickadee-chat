import { useSetting } from '../../hooks/useSetting';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';

export function NotificationsTab(): React.JSX.Element {
  const [notifyMentions, onChangeNotifyMentions] = useSetting('notifyMentions');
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
      <SettingsRow
        label={dnd ? 'Do Not Disturb is on' : 'Do Not Disturb'}
        hint={
          dnd
            ? 'Active. Silences desktop notifications and incoming sounds until turned off in your avatar menu. Mic cues and system alerts still play.'
            : 'Managed from your avatar menu. Silences desktop notifications and incoming sounds while active. Mic cues and system alerts still play.'
        }
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-notify-desktop" title="Desktop notifications" />
      <span className="hint">Only shown while Chickadee is not focused.</span>

      <ToggleRow
        label="Mentions"
        hint="When someone names you in chat."
        value={notifyMentions}
        onChange={onChangeNotifyMentions}
      />
      <ToggleRow
        label="File transfers"
        hint="An incoming offer, or a Trusted File Sender's transfer starting."
        value={notifyTransfers}
        onChange={onChangeNotifyTransfers}
      />
      <ToggleRow
        label="Shared folder downloads"
        hint="Someone starting a download from your shared folder."
        value={notifySharedFolder}
        onChange={onChangeNotifySharedFolder}
      />
      <ToggleRow
        label="Someone arrives"
        hint="Notify when someone joins your room."
        value={presenceNotifyEnabled}
        onChange={onChangePresenceNotifyEnabled}
      />
      <ToggleRow
        label="Taskbar unread badge"
        hint="Unread count on the taskbar icon."
        value={badgeNotificationsEnabled}
        onChange={onChangeBadgeNotificationsEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-notify-arrivals" title="Arrivals, in the app" />

      <ToggleRow
        label="Highlight arrivals"
        hint="Briefly highlights the new arrival's row and tile."
        value={presencePulseEnabled}
        onChange={onChangePresencePulseEnabled}
      />
      <ToggleRow
        label="Read arrivals aloud"
        hint="Announce member arrivals using text-to-speech."
        value={presenceTtsEnabled}
        onChange={onChangePresenceTtsEnabled}
      />
    </>
  );
}
