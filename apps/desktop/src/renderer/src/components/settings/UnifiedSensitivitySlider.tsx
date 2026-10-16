import { useState, useEffect, useRef } from 'react';
import { DEFAULTS } from '../../lib/settings';
import { thresholdToPct } from '../../lib/audioGate';
import { SettingsSlider } from '../SettingsSlider';
import { useMicLevelBar } from './MicMeter';

const DEFAULT_PCT = thresholdToPct(DEFAULTS.vadThreshold);
const MARKERS = [0, 50, 100];
const LABELS = [
  { value: 0, text: 'Low' },
  { value: 50, text: 'Medium' },
  { value: 100, text: 'High' },
];

/**
 * The voice threshold slider: a SettingsSlider with the live mic level drawn
 * inside its track, so the threshold thumb sits directly on the meter.
 */
export function UnifiedSensitivitySlider({
  value,
  onChange,
  defaultValue = DEFAULT_PCT,
}: {
  value: number;
  onChange: (val: number) => void;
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

  useMicLevelBar(barRef);

  return (
    <div
      className={`unified-sensitivity-slider slider-wrap${dragging ? ' is-dragging' : ''}`}
      onPointerDown={() => setDragging(true)}
    >
      <SettingsSlider
        value={value}
        onChange={onChange}
        markers={MARKERS}
        labels={LABELS}
        snapThreshold={1.5}
        defaultValue={defaultValue}
        ariaLabel="Voice threshold"
      >
        <div className="unified-sensitivity-slider__meter">
          <div ref={barRef} className="mic-meter__fill" />
        </div>
      </SettingsSlider>
    </div>
  );
}
