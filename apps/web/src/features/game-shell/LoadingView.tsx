import type { RuntimeStage, RuntimeStatus } from '@rogue-archive/game-api';
import { formatBytes } from './runtime.ts';

const STAGES: { stage: RuntimeStage; label: string }[] = [
  { stage: 'downloading', label: 'Loading game files' },
  { stage: 'initializing', label: 'Starting the runtime' },
  { stage: 'restoring-saves', label: 'Restoring saved games' },
  { stage: 'ready', label: 'Ready' },
];

export function LoadingView({
  title,
  status,
  downloading,
  note,
  onCancel,
}: {
  title: string;
  status: RuntimeStatus;
  /** Game files are coming from the network, not only from this device. */
  downloading: boolean;
  /** Why the game is loading again. */
  note?: string;
  onCancel(): void;
}) {
  const currentIndex = STAGES.findIndex((entry) => entry.stage === status.stage);
  const progress = status.progress;
  return (
    <div className="shell-overlay" role="status" aria-live="polite">
      <div className="shell-panel">
        <p className="eyebrow">Loading</p>
        <h1 className="shell-panel__title">{title}</h1>
        {note ? <p>{note}</p> : null}
        <ol className="stage-list">
          {STAGES.map((entry, index) => {
            const state =
              currentIndex === -1
                ? 'pending'
                : index < currentIndex
                  ? 'done'
                  : index === currentIndex
                    ? 'active'
                    : 'pending';
            return (
              <li key={entry.stage} className={`stage-list__item stage-list__item--${state}`}>
                <span aria-hidden="true">{state === 'done' ? '✓' : state === 'active' ? '›' : '·'}</span>{' '}
                {entry.stage === 'downloading' && downloading ? 'Downloading game files' : entry.label}
                {state === 'done' ? <span className="visually-hidden"> (done)</span> : null}
              </li>
            );
          })}
        </ol>
        {progress && progress.total > 0 ? (
          <div className="progress">
            <progress
              max={progress.total}
              value={progress.loaded}
              aria-label={downloading ? 'Download progress' : 'Loading progress'}
            />
            {downloading ? (
              <span className="muted">
                {formatBytes(progress.loaded)} of {formatBytes(progress.total)}
              </span>
            ) : null}
          </div>
        ) : null}
        <button type="button" className="button button--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
