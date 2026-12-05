import { SquareArrowDownLeft } from 'lucide-react';
import { createPortal } from 'react-dom';
import { returnStage, stageWindowControl, type StageWindow as StageWindowState } from '../lib/stageWindow';
import { WindowControls } from './WindowControls';

const controls = {
  minimize: () => stageWindowControl('minimize'),
  toggleMaximize: () => stageWindowControl('maximize'),
  close: returnStage,
};

/** The stage window's page: a title bar naming who is on stage, over the stage or "Nothing on stage". */
export function StageWindow({
  win,
  title,
  children,
}: {
  win: StageWindowState;
  title: string;
  children: React.ReactNode;
}): React.ReactPortal {
  return createPortal(
    <div className={`stage-window${win.fullScreen ? ' stage-window--fullscreen' : ''}`}>
      <header className="title-bar">
        <span className="stage-window__title">{title}</span>
        <div className="title-bar__right">
          <button className="icon-btn title-bar__action-btn" onClick={returnStage} title="Bring back" aria-label="Bring back">
            <SquareArrowDownLeft size={18} />
          </button>
          <WindowControls controls={controls} />
        </div>
      </header>
      <div
        className="stage-window__stage"
        onDoubleClick={(e) => {
          // A tag check: the element belongs to the window's own realm, so `instanceof` here would fail.
          if ((e.target as Element).tagName === 'VIDEO') stageWindowControl('fullscreen');
        }}
      >
        {children ?? <p className="stage-window__empty">Nothing on stage</p>}
      </div>
    </div>,
    win.root,
  );
}
