import { IconGridPicker } from './IconGridPicker';
import { ROOM_ICONS, RoomIcon } from './RoomIcon';

interface RoomIconPickerProps {
  value: string;
  onPick: (icon: string) => void;
  /** Rendered above the search box. */
  label?: React.ReactNode;
}

/** The room icon grid, shared by Create Room and Room Settings, at the size room rows show. */
export function RoomIconPicker({ value, onPick, label }: RoomIconPickerProps): React.JSX.Element {
  return (
    <IconGridPicker
      names={ROOM_ICONS}
      value={value}
      onPick={onPick}
      renderIcon={(name) => <RoomIcon name={name} />}
      label={label}
    />
  );
}
