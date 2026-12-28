import type { CatalogGame } from '@rogue-archive/catalog';
import type { GameSettingDescriptor } from '@rogue-archive/game-api';
import { useEffect, useState, type ReactNode } from 'react';
import { loadAdapterModule } from '../../app/adapters.ts';
import { gameSettingsScope } from '../../app/settings.tsx';
import { getStore } from '../../app/store.ts';

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="shell-overlay">
      <section className="shell-panel" aria-labelledby="session-title">
        <h1 id="session-title" className="shell-panel__title">
          {title}
        </h1>
        {children}
      </section>
    </div>
  );
}

/** Another tab has the game, or has just taken it. */
export function OtherTabView({
  title,
  moved,
  onTakeOver,
  onLeave,
}: {
  title: string;
  moved: boolean;
  onTakeOver(): void;
  onLeave(): void;
}) {
  return (
    <Panel title={moved ? `${title} moved to another tab` : `${title} is open in another tab`}>
      <p>
        {moved
          ? 'You chose to play there. This tab has stopped, so the two do not overwrite each other’s saves.'
          : 'Two tabs at once would overwrite each other’s saves. Playing here closes the game in the other tab: if you are in the middle of one, save it there first.'}
      </p>
      <div className="shell-panel__actions">
        <button type="button" className="button button--primary" onClick={onTakeOver}>
          Play here instead
        </button>
        <button type="button" className="button button--quiet" onClick={onLeave}>
          Go back
        </button>
      </div>
    </Panel>
  );
}

/** The setting and option of a game that need less memory than what is chosen now. */
async function lighterOption(
  game: CatalogGame,
): Promise<{ key: string; value: string | number; label: string } | null> {
  const [module, store] = await Promise.all([loadAdapterModule(game.adapter!), getStore()]);
  const settings = (await store?.getSettings(gameSettingsScope(game.id))) ?? {};
  const descriptors: readonly GameSettingDescriptor[] = module.createAdapter().settings ?? [];
  for (const descriptor of descriptors) {
    const { key, lowMemory } = descriptor;
    if (lowMemory === undefined || (settings[key] ?? descriptor.default) === lowMemory) continue;
    const option = descriptor.options.find((candidate) => candidate.value === lowMemory);
    if (option) return { key, value: lowMemory, label: `${descriptor.label}: ${option.label}` };
  }
  return null;
}

/** The browser ended the last session while it was being played. */
export function CrashedView({
  game,
  onContinue,
  onLeave,
}: {
  game: CatalogGame;
  /** With the setting the player chose to save memory, if any. */
  onContinue(settings?: Record<string, string | number>): void;
  onLeave(): void;
}) {
  const [lighter, setLighter] = useState<Awaited<ReturnType<typeof lighterOption>>>(null);
  useEffect(() => {
    let cancelled = false;
    lighterOption(game).then(
      (option) => {
        if (!cancelled) setLighter(option);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [game]);
  return (
    <Panel title={`${game.title} ended unexpectedly`}>
      <p>
        The browser closed the page while you were playing, most often because the device ran out of memory.
        You can go on from the last save.
      </p>
      <p className="muted">Closing other tabs and apps first makes it less likely to happen again.</p>
      <div className="shell-panel__actions shell-panel__actions--stack">
        <button type="button" className="button button--primary" onClick={() => onContinue()}>
          Continue
        </button>
        {lighter ? (
          <button
            type="button"
            className="button button--quiet"
            onClick={() => {
              void getStore().then((store) =>
                store?.setSetting(gameSettingsScope(game.id), lighter.key, lighter.value),
              );
              onContinue({ [lighter.key]: lighter.value });
            }}
          >
            Continue with less memory ({lighter.label})
          </button>
        ) : null}
        <button type="button" className="button button--quiet" onClick={onLeave}>
          Back to the library
        </button>
      </div>
    </Panel>
  );
}
