import { useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useOverlay } from '../lib/overlays';

interface SelectOption {
  value: string;
  label: string;
  detail?: string;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
}

const MENU_GAP = 0;
const EDGE_MARGIN = 8;
/** Px: a surface leaving less than this (and less than the menu) would scroll barely a row, so the window bounds it instead. */
const MIN_ROOM = 120;
/** The surfaces a select's menu stays inside: a bar popover, a settings card, a dialog. */
const SELECT_SURFACE = '.menu-surface, .settings-card, .dialog-surface';

export interface SelectMenuPlacement {
  top?: number;
  bottom?: number;
  /** Px the menu may grow on that side; past it, it scrolls. */
  room: number;
}

interface Span {
  top: number;
  bottom: number;
}

function placeWithin(trigger: Span, menuHeight: number, viewportHeight: number, bounds: Span): SelectMenuPlacement {
  const below = Math.max(0, bounds.bottom - EDGE_MARGIN - trigger.bottom - MENU_GAP);
  const above = Math.max(0, trigger.top - MENU_GAP - EDGE_MARGIN - bounds.top);
  if (menuHeight <= below || below >= above) return { top: trigger.bottom + MENU_GAP, room: below };
  return { bottom: viewportHeight - trigger.top + MENU_GAP, room: above };
}

/**
 * Below the trigger when the menu fits there, otherwise on whichever side has
 * more room: a select near the bottom of its surface (or the window) opens
 * upward rather than past its edge.
 */
export function placeSelectMenu(trigger: Span, menuHeight: number, viewportHeight: number, surface?: Span): SelectMenuPlacement {
  const inWindow = placeWithin(trigger, menuHeight, viewportHeight, { top: 0, bottom: viewportHeight });
  if (!surface) return inWindow;
  const inSurface = placeWithin(trigger, menuHeight, viewportHeight, {
    top: Math.max(0, surface.top),
    bottom: Math.min(viewportHeight, surface.bottom),
  });
  return inSurface.room >= Math.min(menuHeight, MIN_ROOM) ? inSurface : inWindow;
}

export function CustomSelect({
  value,
  onChange,
  options,
  className,
}: CustomSelectProps): React.JSX.Element {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [placement, setPlacement] = useState<SelectMenuPlacement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useOverlay({ onClose: () => setAnchor(null), active: anchor !== null });

  const selected = options.find((o) => o.value === value) ?? options[0];
  const up = placement?.bottom !== undefined;

  // The menu's height is only known once it renders; a layout effect places it
  // before the first paint, so it never shows on the wrong side first.
  useLayoutEffect(() => {
    if (anchor && menuRef.current) {
      const surface = triggerRef.current?.closest(SELECT_SURFACE)?.getBoundingClientRect();
      setPlacement(placeSelectMenu(anchor, menuRef.current.offsetHeight, window.innerHeight, surface));
    }
  }, [anchor]);

  function handleOpen(): void {
    setPlacement(null);
    setAnchor(triggerRef.current?.getBoundingClientRect() ?? null);
  }

  function handleSelect(val: string): void {
    onChange(val);
    setAnchor(null);
  }

  return (
    <div className={`custom-select${className ? ` ${className}` : ''}`}>
      <button
        ref={triggerRef}
        className={`custom-select__trigger${anchor ? ' custom-select__trigger--open' : ''}${anchor && up ? ' custom-select__trigger--up' : ''}`}
        onClick={handleOpen}
        type="button"
      >
        <span className="custom-select__trigger-label">
          <span className="custom-select__name">{selected?.label}</span>
          {selected?.detail && <span className="custom-select__detail">· {selected.detail}</span>}
        </span>
        <ChevronDown size={11} />
      </button>

      {anchor && (
        <>
          <div className="backdrop backdrop--dropdown" onClick={() => setAnchor(null)} />
          <div
            ref={menuRef}
            className={`custom-select__menu menu-surface edge-fade${up ? ' custom-select__menu--up' : ''}`}
            style={
              {
                left: anchor.left,
                width: anchor.width,
                top: placement ? placement.top : anchor.bottom + MENU_GAP,
                bottom: placement?.bottom,
                ...(placement ? { '--menu-room': `${placement.room}px` } : {}),
              } as React.CSSProperties
            }
          >
            <ul className="custom-select__list edge-fade__scroll">
              {options.map((opt) => (
                <li key={opt.value}>
                  <button
                    type="button"
                    className={`menu-item custom-select__option${opt.detail ? ' custom-select__option--two-line' : ''}${opt.value === selected?.value ? ' custom-select__option--selected' : ''}`}
                    onClick={() => handleSelect(opt.value)}
                  >
                    <span className="custom-select__text">
                      <span className="custom-select__name">{opt.label}</span>
                      {opt.detail && <span className="custom-select__detail">{opt.detail}</span>}
                    </span>
                    {opt.value === selected?.value && <Check size={12} />}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
