import type { ComponentProps } from 'react';
import { useSetting } from '../hooks/useSetting';
import { useDividerDrag } from '../hooks/useDividerDrag';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { beginDividerDrag, dragDivider } from '../lib/panelLayout';
import type { PanelId } from '../lib/sidePanels';

/**
 * A side panel's frame: its root element, sized by the layout module
 * for `panel`, with the divider that resizes it. The panel renders its content
 * inside, so a drag re-renders this frame and not the content.
 */
export function SidePanel({
  panel,
  className,
  style,
  embedded = false,
  column = false,
  children,
  ...rest
}: ComponentProps<'div'> & {
  panel: PanelId;
  embedded?: boolean;
  /** The frame of a tabs/split column, whose panes are the drop targets. */
  column?: boolean;
}): React.JSX.Element {
  const frame = usePanelLayout((layout) => layout.frames[panel]);
  const [sidebarSide] = useSetting('sidebarSide');
  const mirrored = sidebarSide === 'right';
  // The divider is on the stage-facing edge: the panel's left, so a leftward drag grows it; its right when mirrored.
  const { handleDragStart } = useDividerDrag({
    onStart: beginDividerDrag,
    onDrag: (dx, commit) => dragDivider(panel, mirrored ? dx : -dx, commit),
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
      {...(column ? { 'data-bento-slot': '' } : { 'data-bento-panel': panel })}
      className={`${className ?? ''} side-panel${frame.fill ? ' side-panel--fill' : ''}`}
      style={{ ...style, '--panel-width': frame.width, '--panel-min': frame.min } as React.CSSProperties}
    >
      {frame.divider && (
        <div
          className={`resize-handle side-panel__divider side-panel__divider--${mirrored ? 'right' : 'left'}`}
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
