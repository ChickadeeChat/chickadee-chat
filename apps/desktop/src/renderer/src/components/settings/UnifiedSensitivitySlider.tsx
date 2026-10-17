import { useState, useEffect, useRef } from 'react';
import { useSetting } from '../../hooks/useSetting';
import { thresholdToPct, pctToThreshold } from '../../lib/audioGate';
import { DEFAULTS } from '../../lib/settings';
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
 * The voice threshold slider, bound to `vadThreshold`: a SettingsSlider with the
 * live mic level drawn inside its track, so the threshold thumb sits directly on the meter.
 */
export function UnifiedSensitivitySlider(): React.JSX.Element {
  const [threshold, setThreshold] = useSetting('vadThreshold');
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
      className={`unified-sensitivity-slider${dragging ? ' is-dragging' : ''}`}
      onPointerDown={() => setDragging(true)}
    >
      <SettingsSlider
        value={thresholdToPct(threshold)}
        onChange={(pct) => setThreshold(pctToThreshold(pct))}
        markers={MARKERS}
        labels={LABELS}
        snapThreshold={1.5}
        defaultValue={DEFAULT_PCT}
        ariaLabel="Voice threshold"
      >
        <div className="unified-sensitivity-slider__meter">
          <div ref={barRef} className="mic-meter__fill" />
        </div>
      </SettingsSlider>
    </div>
  );
}
