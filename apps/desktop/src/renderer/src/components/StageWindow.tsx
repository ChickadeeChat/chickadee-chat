import { SquareArrowDownLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDismissTimeout } from '../hooks/useDismissTimeout';
import { returnStage, stageWindowAspect, stageWindowControl, type StageWindow as StageWindowState } from '../lib/stageWindow';
import { WindowControls } from './WindowControls';

const BAR_IDLE_MS = 2000;

const controls = {
  minimize: () => stageWindowControl('minimize'),
  toggleMaximize: () => stageWindowControl('maximize'),
  close: returnStage,
};

/** The stage window's page: the stage or "Nothing on stage", under a title bar shown while the mouse moves. */
export function StageWindow({
  win,
  title,
  children,
}: {
  win: StageWindowState;
  title: string;
  children: React.ReactNode;
}): React.ReactPortal {
  const [bar, setBar] = useState(true);
  const hideBar = useDismissTimeout(() => setBar(false));
  // Shown on open so the bar is discoverable; hidden on a timer, not on leave: Windows reports a leave on entering a drag region.
  useEffect(() => hideBar.arm(BAR_IDLE_MS), [hideBar]);
  const empty = children == null;
  useEffect(() => {
    if (empty) {
      stageWindowAspect(0);
      return;
    }
    // Capture: media events do not bubble. A hidden window's video has no frames (height 0) and keeps the last shape.
    const fit = (e: Event): void => {
      const video = e.target as HTMLVideoElement;
      if (video.tagName === 'VIDEO' && video.videoHeight) stageWindowAspect(video.videoWidth / video.videoHeight);
    };
    win.root.addEventListener('loadedmetadata', fit, true);
    win.root.addEventListener('resize', fit, true);
    return () => {
      win.root.removeEventListener('loadedmetadata', fit, true);
      win.root.removeEventListener('resize', fit, true);
    };
  }, [empty, win.root]);
  return createPortal(
    <div
      className={`stage-window${bar ? ' stage-window--bar' : ''}${win.fullScreen ? ' stage-window--fullscreen' : ''}`}
      onMouseMove={() => {
        setBar(true);
        hideBar.arm(BAR_IDLE_MS);
      }}
    >
      {bar && (
        <header className="title-bar stage-window__bar">
          <span className="stage-window__title">{title}</span>
          <div className="title-bar__right">
            <button className="icon-btn title-bar__action-btn" onClick={returnStage} title="Bring back" aria-label="Bring back">
              <SquareArrowDownLeft size={18} />
            </button>
            <WindowControls controls={controls} />
          </div>
        </header>
      )}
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
