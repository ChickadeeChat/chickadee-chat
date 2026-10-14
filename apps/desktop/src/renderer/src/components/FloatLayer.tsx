import { useSyncExternalStore } from 'react';
import { readFloats, subscribeFloats } from '../lib/floatParticles';
import { withAlpha } from '../lib/userColors';

export function FloatLayer(): React.JSX.Element {
  const floats = useSyncExternalStore(subscribeFloats, readFloats);
  return (
    <>
      {floats.map((f) => (
        <div
          key={f.id}
          className={`float-reaction float-reaction--${f.kind}`}
          style={
            {
              left: `${f.x}%`,
              bottom: `${f.bottom}px`,
              '--fr-rise': `${f.rise}px`,
              '--fr-sway': `${f.sway}px`,
              '--fr-spin': `${f.spin}deg`,
              '--fr-life': `${f.duration}ms`,
              // Notes only — emoji carry their own color, so reactions leave
              // both vars unset and fall through to the CSS defaults.
              ...(f.color ? { '--fr-color': f.color, '--fr-glow': withAlpha(f.color, 44) } : {}),
            } as React.CSSProperties
          }
        >
          <span className="float-reaction__inner">{f.glyph}</span>
        </div>
      ))}
    </>
  );
}
