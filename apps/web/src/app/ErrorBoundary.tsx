import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  failed: boolean;
}

/** Instead of a blank page when something on it breaks. Saved games are not touched. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page page--narrow" role="alert">
        <h1 className="page-title">This page stopped working</h1>
        <p>Your saved games are stored separately and are not affected.</p>
        <div className="button-row">
          <button type="button" className="button button--primary" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button
            type="button"
            className="button button--quiet"
            onClick={() => {
              window.location.hash = '#/';
              window.location.reload();
            }}
          >
            Return to the library
          </button>
        </div>
      </main>
    );
  }
}
