import { useSetting } from '../../hooks/useSetting';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';
import { ToggleRow } from './ToggleRow';

export function NotificationsTab(): React.JSX.Element {
  const [notifyMentions, onChangeNotifyMentions] = useSetting('notifyMentions');
  const [notifyTransfers, onChangeNotifyTransfers] = useSetting('notifyTransfers');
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
            ? 'Every desktop notification below and the sounds other people cause — joins, leaves, chat, spotlight, screen share, file transfers — are silenced until you switch back from your avatar menu. Your own mute and deafen cues, and moderation or connection warnings, still play.'
            : 'Set from your avatar menu. While on, it silences every desktop notification below and the sounds other people cause — joins, leaves, chat, spotlight, screen share, file transfers. Your own mute and deafen cues, and moderation or connection warnings, still play.'
        }
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-notify-desktop" title="Desktop notifications" />
      <span className="hint">Only while the window is not focused — in the app, the panel or tile is the feedback.</span>

      <ToggleRow
        label="Mentions"
        hint="When someone names you in chat."
        value={notifyMentions}
        onChange={onChangeNotifyMentions}
      />
      <ToggleRow
        label="File transfers"
        hint="An incoming offer, or a trusted sender's transfer starting."
        value={notifyTransfers}
        onChange={onChangeNotifyTransfers}
      />
      <ToggleRow
        label="Someone arrives"
        hint="When someone joins your room. The only channel besides sound that reaches a fullscreen game."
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
        hint="Speaks “Alice joined the room” in their own voice, just after the join sound."
        value={presenceTtsEnabled}
        onChange={onChangePresenceTtsEnabled}
      />
    </>
  );
}
