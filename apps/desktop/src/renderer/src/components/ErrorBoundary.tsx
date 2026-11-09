import { Component, lazy, Suspense, useState, type ErrorInfo, type ReactNode } from 'react';
import { Bug } from 'lucide-react';
import { openModal, closeModal, useOpenModal } from '../lib/modals';
import type { PanelId } from '../lib/sidePanels';
import { showToast } from '../lib/toasts';
import { SidePanel } from './SidePanel';

// Code-split as in App: it loads only when someone reports from the crash screen.
const ReportProblemModal = lazy(() => import('./ReportProblemModal').then((m) => ({ default: m.ReportProblemModal })));

interface ErrorBoundaryProps {
  children: ReactNode;
  /** In place of what threw, the app-wide crash screen by default; `reset` renders the children anew. */
  fallback?: (reset: () => void) => ReactNode;
  /** Once per throw, after the log line. */
  onError?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Catches uncaught renderer errors and shows the message instead of letting
 * React unmount the whole tree into a silent blank window.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Renderer error boundary caught:', error, info.componentStack);
    this.props.onError?.();
  }

  private reset = (): void => this.setState({ error: null });

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return this.props.fallback ? this.props.fallback(this.reset) : <CrashScreen message={error.message} />;
  }
}

/** App itself threw, so its modal slot is gone: the report opens from here. */
function CrashScreen({ message }: { message: string }): React.JSX.Element {
  const [reporting, setReporting] = useState(false);
  return (
    <div className="crash">
      <h1 className="crash__title">Something went wrong</h1>
      <pre className="crash__message">{message}</pre>
      <div className="crash__actions">
        <button className="btn btn--primary" onClick={() => window.location.reload()}>Reload</button>
        <button className="btn btn--secondary" onClick={() => setReporting(true)}>Report a problem</button>
      </div>
      {reporting && (
        <Suspense fallback={null}>
          <ReportProblemModal onClose={() => setReporting(false)} />
        </Suspense>
      )}
    </div>
  );
}

/** A panel that threw, in its own frame so the layout holds and the call goes on. */
export function PanelCrash({ panel, embedded, onRetry }: { panel: PanelId; embedded?: boolean; onRetry: () => void }): React.JSX.Element {
  return (
    <SidePanel panel={panel} embedded={embedded}>
      <div className="crash crash--panel">
        <p>This panel ran into a problem.</p>
        <div className="crash__actions">
          <button className="btn btn--secondary" onClick={onRetry}>Try again</button>
          <button className="btn btn--ghost" onClick={() => openModal({ kind: 'report' })}>Report</button>
        </div>
      </div>
    </SidePanel>
  );
}

function windowCrashed(): void {
  closeModal();
  showToast('That window ran into a problem and closed', {
    ms: 15_000,
    action: { label: 'Report', icon: Bug, run: () => openModal({ kind: 'report' }) },
  });
}

/** Around the modal slot's windows: one that throws closes. Keyed by the open window, so the next one opens fresh. */
export function WindowBoundary({ children }: { children: ReactNode }): React.JSX.Element {
  const modal = useOpenModal();
  return (
    <ErrorBoundary key={modal?.kind ?? ''} fallback={() => null} onError={windowCrashed}>
      {children}
    </ErrorBoundary>
  );
}
