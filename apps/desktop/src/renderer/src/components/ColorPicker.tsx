import { RotateCcw } from 'lucide-react';
import { USER_COLORS } from '../lib/userColors';

interface ColorPickerProps {
  /** The selected color ('#rrggbb'); '' or null when nothing is picked. */
  value: string | null | undefined;
  onPick: (color: string) => void;
  /** Names the thing being colored in the swatch labels, e.g. 'accent color'. */
  label: string;
  presets?: readonly string[];
  /** Offers a Reset button to return to default/unset color. */
  onReset?: () => void;
}

export function ColorPicker({ value, onPick, label, presets = USER_COLORS, onReset }: ColorPickerProps): React.JSX.Element {
  const shown = (value || '').toLowerCase();
  return (
    <div className="color-picker">
      <div className="accent-swatches">
        {presets.map((color) => (
          <button
            key={color}
            type="button"
            className={`accent-swatch${color.toLowerCase() === shown ? ' accent-swatch--active' : ''}`}
            style={{ background: color }}
            onClick={() => onPick(color)}
            aria-label={`Use ${label} ${color}`}
          />
        ))}
        {onReset && (
          <button
            type="button"
            className="accent-swatch accent-swatch--action"
            title={`Reset ${label} to default`}
            aria-label={`Reset ${label} to default`}
            onClick={onReset}
          >
            <RotateCcw size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
