import { useKeyHookBlocked } from '../../lib/keyHook';
import { BindingRow } from './BindingRow';
import { SegmentedRow } from './SegmentedRow';
import { SettingsCard } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { ROWS } from './settingsRows';

interface CardProps {
  id: string;
  wide?: boolean;
}

export function VoiceKeybindsCard({ id, wide }: CardProps): React.JSX.Element {
  const hookBlocked = useKeyHookBlocked();
  return (
    <SettingsCard id={id} wide={wide}>
      {hookBlocked && <SettingsRow label="Keybinds work only while Chickadee is focused" hint="Its keyboard hook couldn't start." />}
      <SegmentedRow row={ROWS.muteMode} />
      <SegmentedRow row={ROWS.deafenMode} />
      <SegmentedRow row={ROWS.pttMode} />

      <BindingRow row={ROWS.muteKey} />
      <BindingRow row={ROWS.deafenKey} />
      <BindingRow row={ROWS.pushToTalkKey} />
      <BindingRow row={ROWS.leaveRoomKey} />
    </SettingsCard>
  );
}

export function VideoKeybindsCard({ id, wide }: CardProps): React.JSX.Element {
  return (
    <SettingsCard id={id} wide={wide}>
      <BindingRow row={ROWS.cameraKey} />
      <BindingRow row={ROWS.screenShareKey} />
      <BindingRow row={ROWS.watchStageKey} />
    </SettingsCard>
  );
}

export function ChatKeybindsCard({ id, wide }: CardProps): React.JSX.Element {
  return (
    <SettingsCard id={id} wide={wide}>
      <BindingRow row={ROWS.chatPanelKey} />
    </SettingsCard>
  );
}

export function TtsKeybindsCard({ id, wide }: CardProps): React.JSX.Element {
  return (
    <SettingsCard id={id} wide={wide}>
      <BindingRow row={ROWS.ttsToggleKey} />
      <BindingRow row={ROWS.ttsStopKey} />
      <BindingRow row={ROWS.speakForMeKey} />
    </SettingsCard>
  );
}
