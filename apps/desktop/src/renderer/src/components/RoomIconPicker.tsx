import { useState } from 'react';
import { ROOM_ICONS, RoomIcon } from './RoomIcon';

interface RoomIconPickerProps {
  value: string;
  onPick: (icon: string) => void;
  /** Rendered above the search box, inside the same `.field` it is styled by. */
  label?: React.ReactNode;
}

/** The searchable room icon grid, shared by Create Room and Room Settings. */
export function RoomIconPicker({ value, onPick, label }: RoomIconPickerProps): React.JSX.Element {
  const [search, setSearch] = useState('');

  const filteredIcons = ROOM_ICONS.filter((name) =>
    name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <>
      <div className="field">
        {label}
        <input
          type="text"
          className="room-modal__search-input"
          placeholder="Search icons..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ marginBottom: 0 }}
        />
      </div>

      <div className="room-modal__icon-container">
        <div className="icon-grid">
          {filteredIcons.map((name) => (
            <button
              key={name}
              className={`icon-grid__item${value === name ? ' icon-grid__item--active' : ''}`}
              onClick={() => onPick(name)}
              title={name.replace(/-/g, ' ')}
            >
              <RoomIcon name={name} size={32} />
            </button>
          ))}
          {filteredIcons.length === 0 && (
            <div style={{ gridColumn: 'span 6', textAlign: 'center', padding: 'var(--s-5)', color: 'var(--dim)', fontSize: 'var(--fs-1)' }}>
              No icons found
            </div>
          )}
        </div>
      </div>
    </>
  );
}
