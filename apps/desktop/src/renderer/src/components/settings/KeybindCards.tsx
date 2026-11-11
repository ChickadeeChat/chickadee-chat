import { useKeyHookBlocked } from '../../lib/keyHook';
import { BindingRow } from './BindingRow';
import { SegmentedRow } from './SegmentedRow';
import { SettingsCard } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { ROWS } from './settingsRows';

export const HOLD_TOGGLE = [
  { value: 'hold' as const, label: 'Hold' },
  { value: 'toggle' as const, label: 'Toggle' },
];

interface CardProps {
  id: string;
  wide?: boolean;
}

export function VoiceKeybindsCard({ id, wide }: CardProps): React.JSX.Element {
  const hookBlocked = useKeyHookBlocked();
  return (
    <SettingsCard id={id} wide={wide}>
      {hookBlocked && <SettingsRow label="Keybinds work only while Chickadee is focused" hint="Its keyboard hook couldn't start." />}
      <SegmentedRow row={ROWS.muteMode} options={HOLD_TOGGLE} />
      <SegmentedRow row={ROWS.deafenMode} options={HOLD_TOGGLE} />
      <SegmentedRow row={ROWS.pttMode} options={HOLD_TOGGLE} />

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
