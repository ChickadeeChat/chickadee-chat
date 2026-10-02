import { useEffect, useRef, type RefObject } from 'react';
import { thresholdToPct } from '../../lib/audioGate';
import { subscribeMicLevel, useMicAnalyser } from '../../lib/micLevel';

/** Drives `ref`'s width from the mic level, touching only its width and clipping class: the fill's own classes stay. */
export function useMicLevelBar(ref: RefObject<HTMLDivElement | null>): void {
  const analyser = useMicAnalyser();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!analyser) {
      el.style.width = '0%';
      el.classList.remove('mic-meter__fill--clipping');
      return;
    }
    return subscribeMicLevel((rms) => {
      el.style.width = `${thresholdToPct(rms)}%`;
      el.classList.toggle('mic-meter__fill--clipping', rms > 0.95);
    });
  }, [analyser, ref]);
}

export function MicLevelMeter({
  online,
  threshold,
}: {
  online: boolean;
  threshold?: number;
}): React.JSX.Element {
  const barRef = useRef<HTMLDivElement>(null);
  useMicLevelBar(barRef);

  const markerPosition = threshold !== undefined ? thresholdToPct(threshold) : null;

  return (
    <div className="mic-meter">
      <div className="mic-meter__track">
        <div ref={barRef} className="mic-meter__fill" />
        {markerPosition !== null && (
          <div
            className="mic-meter__gate-marker"
            style={{ left: `${markerPosition}%` }}
            title={`Gate Threshold: ${markerPosition}%`}
          />
        )}
      </div>
      <span className="mic-meter__label">
        {online ? 'Live input' : 'Mic offline'}
      </span>
    </div>
  );
}
