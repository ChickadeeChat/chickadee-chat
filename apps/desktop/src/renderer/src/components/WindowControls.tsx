import { Minus, Square, X } from 'lucide-react';

interface WindowControlsProps {
  /** Omit the maximize button (e.g. a fixed-size compact dock). Default true. */
  showMaximize?: boolean;
  /** What the buttons act on: the main window by default. */
  controls?: { minimize: () => void; toggleMaximize: () => void; close: () => void };
}

/** Custom min/max/close buttons for the frameless window. */
export function WindowControls({ showMaximize = true, controls }: WindowControlsProps): React.JSX.Element {
  const wc = controls ?? window.chickadee?.windowControls;
  return (
    <div className="winctl">
      <button className="icon-btn winctl__btn" onClick={() => wc?.minimize()} aria-label="Minimize">
        <Minus size={18} />
      </button>
      {showMaximize && (
        <button className="icon-btn winctl__btn" onClick={() => wc?.toggleMaximize()} aria-label="Maximize">
          <Square size={18} />
        </button>
      )}
      <button
        className="icon-btn winctl__btn winctl__btn--close"
        onClick={() => wc?.close()}
        aria-label="Close"
      >
        {/* Lucide's X spans only half its box; 20px matches its weight to the minus and square. */}
        <X size={20} absoluteStrokeWidth strokeWidth={1.5} />
      </button>
    </div>
  );
}
