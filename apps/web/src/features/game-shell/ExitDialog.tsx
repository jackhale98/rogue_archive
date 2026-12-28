import type { GameExitPrompt } from '@rogue-archive/game-api';
import { useEffect, useRef } from 'react';

interface ExitDialogProps {
  title: string;
  prompt: GameExitPrompt;
  /** The option being carried out (saving...), if any. */
  busy: string | null;
  error: string | null;
  onChoose(optionId: string): void;
  onCancel(): void;
}

/** Asked before leaving a game in progress: how saving works, and the ways to leave. */
export function ExitDialog({ title, prompt, busy, error, onChoose, onCancel }: ExitDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    first.current?.focus();
    return () => dialog?.close();
  }, []);
  const busyLabel = prompt.options.find((option) => option.id === busy)?.label;
  // Buttons stay focusable while the game saves, so the focus doesn't fall to the page.
  const choose = (action: () => void) => () => {
    if (busy === null) action();
  };
  return (
    <dialog
      ref={ref}
      className="shell-panel shell-dialog"
      aria-labelledby="exit-title"
      onCancel={(event) => {
        event.preventDefault();
        choose(onCancel)();
      }}
      onKeyDown={(event) => {
        // Handled here so that a second Escape can't close it over our heads.
        if (event.key !== 'Escape') return;
        event.preventDefault();
        choose(onCancel)();
      }}
    >
      <h1 id="exit-title" className="shell-panel__title">
        Leave {title}?
      </h1>
      <p>{prompt.message}</p>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      {busy ? (
        <p role="status" className="muted">
          {busyLabel ? `${busyLabel}…` : 'Saving…'}
        </p>
      ) : null}
      <div className="shell-panel__actions shell-panel__actions--stack">
        {prompt.options.map((option, index) => (
          <button
            key={option.id}
            ref={index === 0 ? first : undefined}
            type="button"
            aria-disabled={busy !== null || undefined}
            className={`button ${option.primary ? 'button--primary' : option.destructive ? 'button--danger' : 'button--quiet'}`}
            onClick={choose(() => onChoose(option.id))}
          >
            {option.label}
          </button>
        ))}
        <button
          type="button"
          className="button button--quiet"
          aria-disabled={busy !== null || undefined}
          onClick={choose(onCancel)}
        >
          Keep playing
        </button>
      </div>
    </dialog>
  );
}
