import { Plus } from 'lucide-react';

interface SpaceManagePanelProps {
  open: boolean;
  /** Every space except the active one — the switch list. */
  otherSpaces: { id: string; name: string }[];
  onSelectSpace: (spaceId: string) => void;
  onCreateSpace: () => void;
  onJoinSpace: () => void;
  /** Every action here closes the panel behind it. */
  onClose: () => void;
}

/** The disclosure below the space banner: switch spaces, or add another. */
export function SpaceManagePanel({
  open,
  otherSpaces,
  onSelectSpace,
  onCreateSpace,
  onJoinSpace,
  onClose,
}: SpaceManagePanelProps): React.JSX.Element {
  const pick = (fn: () => void) => () => {
    fn();
    onClose();
  };

  return (
    <div className={`space-manage-panel${open ? ' space-manage-panel--open' : ''}`}>
      <div className="space-manage-panel__inner">
        <div className="space-manage-panel__card">
          {otherSpaces.length > 0 && (
            <div className="space-manage-panel__list">
              {otherSpaces.map((s) => (
                <button key={s.id} className="menu-item" onClick={pick(() => onSelectSpace(s.id))}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
                </button>
              ))}
            </div>
          )}
          <div className="space-manage-panel__footer">
            <button className="menu-item" onClick={pick(onCreateSpace)}>
              <Plus size={12} />
              <span>Create Space</span>
            </button>
            <button className="menu-item" onClick={pick(onJoinSpace)}>
              <Plus size={12} />
              <span>Join Space</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
