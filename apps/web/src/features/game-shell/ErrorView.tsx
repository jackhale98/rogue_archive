import { useState } from 'react';
import type { ShellError } from './errors.ts';

interface Props {
  error: ShellError;
  onRetry(): void;
  onExit(): void;
  /** Hands over the saved games; resolves to what to tell the player. */
  onExport?: () => Promise<string>;
}

export function ErrorView({ error, onRetry, onExit, onExport }: Props) {
  const [exported, setExported] = useState<{ text: string; error?: boolean } | null>(null);
  return (
    <div className="shell-overlay">
      <div className="shell-panel">
        <div role="alert">
          <p className="eyebrow">{error.reload ? 'New version' : 'Something went wrong'}</p>
          <h1 className="shell-panel__title">{error.title}</h1>
          <p>{error.message}</p>
          {error.action ? <p className="muted">{error.action}</p> : null}
        </div>
        {exported ? (
          <p role={exported.error ? 'alert' : 'status'} className={exported.error ? 'error-text' : ''}>
            {exported.text}
          </p>
        ) : null}
        <div className="shell-panel__actions">
          {error.reload ? (
            <button type="button" className="button button--primary" onClick={() => window.location.reload()}>
              Reload
            </button>
          ) : (
            <button type="button" className="button button--primary" onClick={onRetry}>
              Try again
            </button>
          )}
          {onExport ? (
            <button
              type="button"
              className="button button--quiet"
              onClick={() =>
                void onExport().then(
                  (text) => setExported({ text }),
                  (reason: unknown) =>
                    setExported({
                      text: reason instanceof Error ? reason.message : String(reason),
                      error: true,
                    }),
                )
              }
            >
              Export saves
            </button>
          ) : null}
          <button type="button" className="button button--quiet" onClick={onExit}>
            Back to the library
          </button>
        </div>
      </div>
    </div>
  );
}
