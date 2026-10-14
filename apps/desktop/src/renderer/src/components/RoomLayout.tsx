import { MAX_PEERS_HYBRID } from '@chickadee/shared';
import { useWheelScrollX } from '../hooks/useWheelScrollX';

/** Same element types at the same positions in both layouts, only classes change, so the tiles are never remounted. */
export function RoomLayout({
  stage,
  count,
  tiles,
  toasts,
}: {
  stage: React.ReactNode | null;
  count: number;
  tiles: React.ReactNode;
  toasts: React.ReactNode;
}): React.JSX.Element {
  const wheelRef = useWheelScrollX();
  const theater = stage != null;
  return (
    <div className="room-column">
      <div className={theater ? 'presentation' : 'room'}>
        {theater && (
          <div className="stage" data-count={1}>
            {stage}
          </div>
        )}
        <div className={theater ? 'filmstrip-frame' : 'room__pass'}>
          <div className={theater ? 'filmstrip-fade edge-fade edge-fade--x' : 'room__pass'}>
            <ul
              className={theater ? 'filmstrip edge-fade__scroll' : 'grid'}
              ref={wheelRef}
              data-count={Math.min(count, MAX_PEERS_HYBRID)}
            >
              {tiles}
            </ul>
          </div>
        </div>
        {toasts}
      </div>
    </div>
  );
}
