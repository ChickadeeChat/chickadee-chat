import { useState, useEffect, useRef } from 'react';
import { DEFAULTS } from '../../lib/settings';
import { thresholdToPct } from '../../lib/audioGate';

const DEFAULT_PCT = thresholdToPct(DEFAULTS.vadThreshold);
const MARKERS = [0, 50, 100];
const LABELS = [
  { value: 0, text: 'Low' },
  { value: 50, text: 'Medium' },
  { value: 100, text: 'High' },
];

const tickLeft = (pct: number): string => `calc(${pct}% + ${8 - (pct / 100) * 16}px)`;

/**
 * A unified sensitivity slider for voice threshold: the live mic level meter
 * is rendered directly inside the slider track, and the threshold thumb sits
 * directly on top of it. When input crosses the threshold, the fill lights
 * up green; below threshold, it remains subdued amber/dim.
 */
export function UnifiedSensitivitySlider({
  value,
  onChange,
  bars,
  defaultValue = DEFAULT_PCT,
}: {
  value: number;
  onChange: (val: number) => void;
  bars: React.MutableRefObject<Set<HTMLDivElement>>;
  defaultValue?: number;
}): React.JSX.Element {
  const barRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!dragging) return;
    const handleUp = () => setDragging(false);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('blur', handleUp);
    return () => {
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('blur', handleUp);
    };
  }, [dragging]);

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    bars.current.add(el);
    return () => {
      bars.current.delete(el);
    };
  }, [bars]);

  useEffect(() => {
    if (barRef.current) {
      barRef.current.dataset.threshold = String(value);
    }
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = parseFloat(e.target.value);
    // Magnetic snap to markers
    for (const m of MARKERS) {
      if (Math.abs(m - val) <= 1.5) {
        val = m;
        break;
      }
    }
    onChange(val);
  };

  return (
    <div className="unified-sensitivity-slider">
      <div className="unified-sensitivity-slider__container">
        <div
          className="unified-sensitivity-slider__track"
          style={{
            background: `linear-gradient(to right, var(--orange) 0%, var(--orange) ${value}%, var(--border) ${value}%, var(--border) 100%)`,
          }}
        >
          <div
            ref={barRef}
            className="unified-sensitivity-slider__fill"
          />
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          onChange={handleChange}
          onPointerDown={() => setDragging(true)}
          className={`settings-slider settings-slider--sensitivity${dragging ? ' is-dragging' : ''}`}
          aria-label="Voice threshold"
        />
        <div
          className="settings-slider-tick"
          style={{ left: tickLeft(value) }}
        />
        {MARKERS.map((m) => (
          <div
            key={m}
            className="settings-slider-tick"
            style={{ left: tickLeft(m) }}
          />
        ))}
      </div>
      <div className="settings-slider-labels">
        {LABELS.map((l) => (
          <span
            key={l.value}
            className={`settings-slider-labels__center${l.value === defaultValue ? ' settings-slider-labels__center--default' : ''}`}
            style={{ left: tickLeft(l.value) }}
          >
            {l.text}
          </span>
        ))}
      </div>
    </div>
  );
}
