import React from 'react';

// Eagerly load all SVGs in g:\Code\chickadee-chat\apps\desktop\src\renderer\src\assets\room-icons\
const svgModules = import.meta.glob('../assets/room-icons/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

// One `{__html}` object per icon, made once: React 19 rewrites innerHTML whenever
// that object's identity changes, which replaced the SVG under a press mid-click and lost the click.
const ICON_HTML = new Map(
  Object.entries(svgModules).map(([path, raw]) => [path.slice(path.lastIndexOf('/') + 1).replace('.svg', ''), { __html: raw }]),
);

export const ROOM_ICONS = [...ICON_HTML.keys()].sort((a, b) => a.localeCompare(b));

/** Shorter than the server's display-name clamp, so a name fits a sidebar row beside its count. */
export const MAX_ROOM_LABEL_LEN = 24;

interface RoomIconProps {
  name: string;
  size?: number;
  className?: string;
}

/**
 * Renders a custom room icon from the SVG files in assets/room-icons/.
 */
export function RoomIcon({ name, size = 24, className }: RoomIconProps): React.JSX.Element {
  const html = ICON_HTML.get(name);

  if (html) {
    return (
      <span
        className={`room-icon-svg ${className || ''}`}
        style={{ width: size, height: size, display: 'inline-flex' }}
        dangerouslySetInnerHTML={html}
      />
    );
  }

  // Fallback to text rendering (which will just be the string itself)
  return <span className={className}>{name}</span>;
}
