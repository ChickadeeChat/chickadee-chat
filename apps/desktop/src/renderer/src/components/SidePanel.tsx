import type { ComponentProps } from 'react';
import { useDividerDrag } from '../hooks/useDividerDrag';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { beginDividerDrag, dragDivider } from '../lib/panelLayout';
import type { PanelId } from '../lib/sidePanels';

/**
 * A side panel's frame: its root element, sided and sized by the layout module
 * for `panel`, with the divider that resizes it. The panel renders its content
 * inside, so a drag re-renders this frame and not the content.
 */
export function SidePanel({
  panel,
  className,
  style,
  embedded = false,
  children,
  ...rest
}: ComponentProps<'div'> & { panel: PanelId; embedded?: boolean }): React.JSX.Element {
  const frame = usePanelLayout((layout) => layout.frames[panel]);
  // A divider on the panel's LEFT edge grows it with a leftward drag (a
  // negative screenX delta); on the right it is the mirror image.
  const grow = frame.divider === 'right' ? 1 : -1;
  const { handleDragStart } = useDividerDrag({
    onStart: beginDividerDrag,
    onDrag: (dx, commit) => dragDivider(panel, grow * dx, commit),
  });

  if (embedded) {
    return (
      <div
        {...rest}
        data-bento-panel={panel}
        className={`${className ?? ''} side-panel side-panel--embedded`}
        style={style}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      {...rest}
      data-bento-panel={panel}
      className={`${className ?? ''} side-panel${frame.side === 'left' ? ' side-panel--left' : ''}${frame.fill ? ' side-panel--fill' : ''}`}
      style={{ ...style, '--panel-width': frame.width } as React.CSSProperties}
    >
      {frame.divider && (
        <div
          className={`resize-handle side-panel__divider side-panel__divider--${frame.divider}`}
          onPointerDown={handleDragStart}
          title={`Drag to resize ${panel}`}
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${panel} panel`}
        />
      )}
      {children}
    </div>
  );
}
