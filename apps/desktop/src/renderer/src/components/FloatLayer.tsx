import { useSyncExternalStore } from 'react';
import { readFloats, subscribeFloats } from '../lib/floatParticles';
import { resolveSoundboardIcon } from '../lib/soundboardIcons';

export function FloatLayer(): React.JSX.Element {
  const floats = useSyncExternalStore(subscribeFloats, readFloats);
  return (
    <>
      {floats.map((f) => {
        const Icon = f.icon ? resolveSoundboardIcon(f.icon) : null;
        return (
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
                // Soundboard particles only: emoji carry their own color, so
                // reactions leave it unset and fall through to the CSS default.
                ...(f.color ? { '--fr-color': f.color } : {}),
              } as React.CSSProperties
            }
          >
            <span className="float-reaction__inner">{Icon ? <Icon size="1em" aria-hidden /> : f.glyph}</span>
          </div>
        );
      })}
    </>
  );
}
