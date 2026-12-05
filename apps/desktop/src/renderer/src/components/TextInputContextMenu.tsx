import { ClipboardPaste, Copy, Scissors } from 'lucide-react';
import type { TextEditAction } from '../../../ipc/channels';
import { ContextMenu } from './ContextMenu';

export interface TextInputMenuTarget {
  x: number;
  y: number;
  canCut: boolean;
  canCopy: boolean;
  canPaste: boolean;
  /** The misspelled word under the click, '' for none. */
  misspelled: string;
  suggestions: string[];
}

interface TextInputContextMenuProps {
  menu: TextInputMenuTarget;
  onAction: (action: TextEditAction, text?: string) => void;
  onClose: () => void;
}

/** Right-click context menu for any text field: spelling fixes, then Cut / Copy / Paste. */
export function TextInputContextMenu({ menu, onAction, onClose }: TextInputContextMenuProps): React.JSX.Element {
  const isMac =
    window.chickadee?.platform === 'darwin' ||
    (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform));
  const mod = isMac ? '⌘' : 'Ctrl+';

  return (
    <ContextMenu x={menu.x} y={menu.y} onClose={onClose} nested>
      <>
        {menu.misspelled && (
          <>
            {menu.suggestions.map((s) => (
              <button
                key={s}
                className="menu-item"
                onClick={() => {
                  onClose();
                  onAction('replace-misspelling', s);
                }}
              >
                {s}
              </button>
            ))}
            <button
              className="menu-item"
              onClick={() => {
                onClose();
                onAction('add-to-dictionary', menu.misspelled);
              }}
            >
              Add to dictionary
            </button>
            <hr className="menu-divider" />
          </>
        )}
        <button
          className="menu-item"
          disabled={!menu.canCut}
          onClick={() => {
            onClose();
            onAction('cut');
          }}
        >
          <Scissors size={14} />
          <span>Cut</span>
          <span className="menu-item__shortcut">{mod}X</span>
        </button>
        <button
          className="menu-item"
          disabled={!menu.canCopy}
          onClick={() => {
            onClose();
            onAction('copy');
          }}
        >
          <Copy size={14} />
          <span>Copy</span>
          <span className="menu-item__shortcut">{mod}C</span>
        </button>
        <button
          className="menu-item"
          disabled={!menu.canPaste}
          onClick={() => {
            onClose();
            onAction('paste');
          }}
        >
          <ClipboardPaste size={14} />
          <span>Paste</span>
          <span className="menu-item__shortcut">{mod}V</span>
        </button>
      </>
    </ContextMenu>
  );
}
