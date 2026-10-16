import { useEffect, type RefObject } from 'react';
import { thresholdToPct } from '../../lib/audioGate';
import { subscribeMicLevel, useMicAnalyser } from '../../lib/micLevel';

/** Slides a full-width `.mic-meter__fill` to `pct`; transform, not width, because it is rewritten every 20 ms. */
export function setMeterLevel(el: HTMLElement, pct: number): void {
  el.style.transform = `translateX(${pct - 100}%)`;
}

/** Drives `ref`'s level from the mic, touching only its transform and clipping class: the fill's own classes stay. */
export function useMicLevelBar(ref: RefObject<HTMLDivElement | null>): void {
  const analyser = useMicAnalyser();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!analyser) {
      setMeterLevel(el, 0);
      el.classList.remove('mic-meter__fill--clipping');
      return;
    }
    return subscribeMicLevel((rms) => {
      setMeterLevel(el, thresholdToPct(rms));
      el.classList.toggle('mic-meter__fill--clipping', rms > 0.95);
    });
  }, [analyser, ref]);
}

/** A level bar for the devices card, with an optional threshold marker at `markerPct`. */
export function LevelGauge({
  barRef,
  markerPct,
}: {
  barRef: RefObject<HTMLDivElement | null>;
  markerPct?: number;
}): React.JSX.Element {
  return (
    <div className="mic-meter__gauge">
      <div className="mic-meter__track">
        <div ref={barRef} className="mic-meter__fill" />
      </div>
      {markerPct !== undefined && (
        <div
          className="mic-meter__gate-marker"
          style={{ left: `${markerPct}%` }}
          title={`Gate Threshold: ${markerPct}%`}
        />
      )}
    </div>
  );
}
