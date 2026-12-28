import type { CatalogGame } from '@rogue-archive/catalog';
import type {
  GameAdapter,
  GameCommandDescriptor,
  GameSettingDescriptor,
  SaveFile,
} from '@rogue-archive/game-api';
import {
  MAX_ARCHIVE_BYTES,
  SAVE_ARCHIVE_EXTENSION,
  decodeSaveArchive,
  isSafeSavePath,
} from '@rogue-archive/game-storage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LoadedRuntime } from './runtime.ts';
import { exportSaves, giveFile, replacedFiles } from './save-transfer.ts';

/** Where the menu opens: the gear leads to the preferences, "More" to the commands. */
export type MenuSection = 'preferences' | 'commands';

interface Props {
  /** The section to open at; null: closed. */
  section: MenuSection | null;
  onClose(): void;
  onExit(): void;
  game: CatalogGame;
  adapter: GameAdapter;
  runtime: LoadedRuntime;
  settings: Record<string, unknown>;
  onSetting(key: string, value: string | number): void;
  /** The command list as the game last laid it out (it can change with a setting). */
  palette?: readonly string[];
}

interface PendingImport {
  files: SaveFile[];
  /** A save file of the original game, by itself. */
  native: boolean;
  exportedAt?: string;
  version?: string;
  /** Files here that it would overwrite. */
  replaces: string[];
}

function matches(command: GameCommandDescriptor, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = [command.label, command.shortLabel, command.category, command.description]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  // Keys are exact: "e" and "E" are different commands.
  return command.shortcut === query.trim() || words.every((word) => text.includes(word));
}

export function ShellMenu({
  section,
  onClose,
  onExit,
  game,
  adapter,
  runtime,
  settings,
  onSetting,
  palette: current,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');

  const jump = (id: string, behavior: ScrollBehavior = 'auto') => {
    const heading = dialogRef.current?.querySelector<HTMLElement>(`#${id}`);
    heading?.scrollIntoView({ block: 'start', behavior });
    heading?.focus({ preventScroll: true });
  };

  // A fresh menu each time it opens.
  const [openedAt, setOpenedAt] = useState(section);
  if (openedAt !== section) {
    setOpenedAt(section);
    if (section) setQuery('');
  }
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!section) {
      if (dialog.open) dialog.close();
      return;
    }
    if (!dialog.open) dialog.showModal();
    if (section === 'commands') {
      jump('menu-commands');
      // With a mouse, typing finds a command at once; on a phone it would open the keyboard over them.
      if (window.matchMedia('(pointer: fine)').matches) searchRef.current?.focus({ preventScroll: true });
    } else dialog.scrollTop = 0;
  }, [section]);

  const palette = current ?? adapter.touchLayout?.palette ?? [];
  const commands = adapter.commands.filter((command) => palette.includes(command.id));
  const shown = query.trim() ? commands.filter((command) => matches(command, query)) : commands;
  const categories = [...new Set(shown.map((command) => command.category ?? 'Commands'))];
  const preferences = adapter.settings ?? [];
  const send = (command: GameCommandDescriptor) => {
    dialogRef.current?.close();
    adapter.sendInput({ type: 'command', commandId: command.id });
  };

  return (
    <dialog ref={dialogRef} className="shell-menu" aria-labelledby="shell-menu-title" onClose={onClose}>
      <div className="shell-menu__header">
        <h2 id="shell-menu-title">{game.title}</h2>
        <button
          type="button"
          className="button button--quiet"
          onClick={() => dialogRef.current?.close()}
          autoFocus
        >
          Back to game
        </button>
        <nav className="shell-menu__nav" aria-label="Menu sections">
          {preferences.length > 0 ? (
            <button type="button" onClick={() => jump('menu-prefs')}>
              Preferences
            </button>
          ) : null}
          <button type="button" onClick={() => jump('menu-commands')}>
            Commands
          </button>
          {adapter.capabilities.saveExport ? (
            <button type="button" onClick={() => jump('menu-saves')}>
              Saves
            </button>
          ) : null}
          <button type="button" onClick={() => jump('menu-leave')}>
            Leave
          </button>
        </nav>
      </div>

      {/* Preferences first: the display (text or tiles) is what players look for. */}
      {preferences.length > 0 ? (
        <section className="shell-menu__section" aria-labelledby="menu-prefs">
          <h3 id="menu-prefs" tabIndex={-1}>
            Preferences
          </h3>
          <Preferences descriptors={preferences} values={settings} onSetting={onSetting} />
        </section>
      ) : null}

      <section className="shell-menu__section" aria-labelledby="menu-commands">
        <h3 id="menu-commands" tabIndex={-1}>
          Commands
        </h3>
        <p className="muted">Every command sends the game's original key, shown on the right.</p>
        <input
          ref={searchRef}
          type="search"
          className="command-search"
          aria-label="Find a command"
          placeholder="Find a command or a key"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && query.trim() && shown[0]) {
              event.preventDefault();
              send(shown[0]);
            } else if (event.key === 'Escape' && query) {
              // The first Escape clears the search, the next closes the menu.
              event.preventDefault();
              setQuery('');
            }
          }}
        />
        {shown.length === 0 ? (
          <p className="muted" role="status">
            No command matches “{query.trim()}”.
          </p>
        ) : null}
        {categories.map((category) => (
          <div key={category} className="command-group">
            <h4>{category}</h4>
            <ul className="command-list">
              {shown
                .filter((command) => (command.category ?? 'Commands') === category)
                .map((command) => (
                  <li key={command.id}>
                    <button type="button" className="command-list__button" onClick={() => send(command)}>
                      <span>{command.label}</span>
                      {command.shortcut ? <kbd>{command.shortcut}</kbd> : null}
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </section>

      {adapter.capabilities.saveExport ? (
        <Saves key={openedAt ?? 'closed'} game={game} adapter={adapter} runtime={runtime} onExit={onExit} />
      ) : null}

      <section className="shell-menu__section" aria-labelledby="menu-leave">
        <h3 id="menu-leave" tabIndex={-1}>
          Leave
        </h3>
        <div className="button-row">
          <button type="button" className="button button--danger" onClick={onExit}>
            Leave game
          </button>
        </div>
        {adapter.resumeHint ? <p className="muted">{adapter.resumeHint}</p> : null}
      </section>
    </dialog>
  );
}

function Preferences({
  descriptors,
  values,
  onSetting,
}: {
  descriptors: readonly GameSettingDescriptor[];
  values: Record<string, unknown>;
  onSetting(key: string, value: string | number): void;
}) {
  return (
    <div className="settings-list">
      {descriptors.map((descriptor) => (
        <label key={descriptor.key} className="setting">
          <span className="setting__label">{descriptor.label}</span>
          <span className="setting__description">
            {descriptor.description}
            {descriptor.appliesOn === 'next-launch' ? ' Takes effect next launch.' : ''}
          </span>
          <select
            value={String(values[descriptor.key] ?? descriptor.default)}
            onChange={(event) => {
              const raw = event.target.value;
              const option = descriptor.options.find((candidate) => String(candidate.value) === raw);
              if (option) onSetting(descriptor.key, option.value);
            }}
          >
            {descriptor.options.map((option) => (
              <option key={String(option.value)} value={String(option.value)}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

function plural(count: number): string {
  return `${count} ${count === 1 ? 'file' : 'files'}`;
}

/** Backups: the saves of this browser as a file, and back. */
function Saves({
  game,
  adapter,
  runtime,
  onExit,
}: {
  game: CatalogGame;
  adapter: GameAdapter;
  runtime: LoadedRuntime;
  onExit(): void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingImport | null>(null);
  /** The game in progress is not in the saved files: how to get it there. */
  const [unsaved, setUnsaved] = useState<{ saveLabel?: string } | null>(null);
  const [saveFiles, setSaveFiles] = useState<SaveFile[] | null>(null);
  const nativeExtensions = adapter.nativeSaveExtensions ?? [];
  const isNativeFile = (name: string) => nativeExtensions.some((ext) => name.toLowerCase().endsWith(ext));

  const run = async (task: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await task();
      setMessage(text ? { text } : null);
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      setBusy(false);
    }
  };

  const startExport = () => {
    setPending(null);
    // Many games keep nothing of the game in progress until it is saved: say so
    // rather than hand over a backup without it.
    const prompt = adapter.exitPrompt?.() ?? null;
    if (prompt && !prompt.saved && !unsaved) {
      setMessage(null);
      setUnsaved({ saveLabel: prompt.options.find((option) => option.primary)?.label });
      return;
    }
    setUnsaved(null);
    void run(() => exportSaves(game, adapter, runtime));
  };

  const listFiles = () =>
    run(async () => {
      if (!adapter.exportSaves) throw new Error('This game does not support save export.');
      const files = (await adapter.exportSaves()).filter((file) => isNativeFile(file.path));
      setSaveFiles(files);
      return files.length === 0 ? 'There are no save files yet.' : '';
    });

  const chooseImport = (file: File) =>
    run(async () => {
      setPending(null);
      setUnsaved(null);
      if (file.size > MAX_ARCHIVE_BYTES) throw new Error('That file is too large to be a save.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let next: Omit<PendingImport, 'replaces'>;
      if (isNativeFile(file.name)) {
        // A save file from the desktop game (or downloaded from here), imported byte for byte.
        if (!isSafeSavePath(file.name) || file.name.includes('/'))
          throw new Error(`Unsupported file name: ${file.name}`);
        next = {
          native: true,
          files: [{ path: file.name, bytes, modifiedAt: file.lastModified || Date.now() }],
        };
      } else {
        const archive = await decodeSaveArchive(bytes, game.id);
        next = {
          native: false,
          files: archive.files,
          exportedAt: archive.exportedAt,
          version: archive.gameVersion,
        };
      }
      setPending({ ...next, replaces: await replacedFiles(adapter, next.files) });
      return '';
    });

  const confirmImport = () =>
    run(async () => {
      if (!pending || !adapter.importSaves) throw new Error('This game does not support save import.');
      await adapter.importSaves(pending.files);
      const { files, replaces } = pending;
      setPending(null);
      return [
        `Imported ${plural(files.length)}${replaces.length > 0 ? `, replacing ${plural(replaces.length)}` : ''}.`,
        adapter.resumeHint,
      ]
        .filter(Boolean)
        .join(' ');
    });

  useEffect(() => {
    if (pending || unsaved) document.querySelector('.import-confirm')?.scrollIntoView({ block: 'nearest' });
  }, [pending, unsaved]);

  return (
    <section className="shell-menu__section" aria-labelledby="menu-saves">
      <h3 id="menu-saves" tabIndex={-1}>
        Saved games
      </h3>
      <p className="muted">
        Saves live in this browser. Export them to keep a backup or move them to another device.
        {nativeExtensions.length > 0
          ? ` Individual save files (${nativeExtensions.join(', ')}) also work with the desktop game, in both directions.`
          : ''}
      </p>
      <div className="button-row">
        <button type="button" className="button" disabled={busy} onClick={startExport}>
          Export saves
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => fileRef.current?.click()}>
          Import saves…
        </button>
        {nativeExtensions.length > 0 ? (
          <button type="button" className="button" disabled={busy} onClick={() => void listFiles()}>
            Save files for desktop…
          </button>
        ) : null}
        <input
          ref={fileRef}
          type="file"
          accept={[SAVE_ARCHIVE_EXTENSION, 'application/json', ...nativeExtensions].join(',')}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void chooseImport(file);
          }}
        />
      </div>
      {unsaved ? (
        <div className="import-confirm" role="alert">
          <p>
            <strong>The game you are playing now would not be in the export</strong>, only what is already
            saved.
            {unsaved.saveLabel
              ? ` To include it, choose “${unsaved.saveLabel}” first, then start the game again and export.`
              : ''}
          </p>
          <div className="button-row">
            {unsaved.saveLabel ? (
              <button type="button" className="button button--primary" onClick={onExit}>
                {unsaved.saveLabel}…
              </button>
            ) : null}
            <button type="button" className="button button--quiet" disabled={busy} onClick={startExport}>
              Export without it
            </button>
          </div>
        </div>
      ) : null}
      {saveFiles && saveFiles.length > 0 ? (
        <ul className="save-file-list" aria-label="Save files">
          {saveFiles.map((file) => (
            <li key={file.path}>
              <span className="save-file-list__name">{file.path}</span>
              <span className="muted">{new Date(file.modifiedAt).toLocaleString()}</span>
              <button
                type="button"
                className="button button--small"
                onClick={() => void giveFile(file.bytes, file.path, 'application/octet-stream')}
              >
                Download
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {pending ? (
        <div className="import-confirm">
          {pending.native ? (
            <p>
              Import the save file <strong>{pending.files[0]!.path}</strong>? It will appear in the game's own
              load menu.
            </p>
          ) : (
            <>
              <p>
                Import {plural(pending.files.length)}
                {pending.exportedAt ? ` exported ${new Date(pending.exportedAt).toLocaleString()}` : ''} from
                version {pending.version}?
              </p>
              <ul className="bullet-list import-confirm__files">
                {pending.files.map((file) => (
                  <li key={file.path}>{file.path}</li>
                ))}
              </ul>
              {pending.version !== game.version ? (
                <p className="notice">
                  These saves come from a different game version ({pending.version}); the game decides whether
                  it can load them.
                </p>
              ) : null}
            </>
          )}
          {pending.replaces.length > 0 ? (
            <p className="notice notice--danger" role="alert">
              <strong>
                This replaces {plural(pending.replaces.length)} you have here
                {pending.replaces.length <= 5 ? `: ${pending.replaces.join(', ')}` : ''}.
              </strong>{' '}
              Export your saves first if you want to keep them.
            </p>
          ) : (
            <p className="muted">Your saves here are kept.</p>
          )}
          <div className="button-row">
            <button
              type="button"
              className={`button ${pending.replaces.length > 0 ? 'button--danger' : 'button--primary'}`}
              disabled={busy}
              onClick={() => void confirmImport()}
            >
              {pending.replaces.length > 0 ? 'Replace and import' : 'Import'}
            </button>
            <button type="button" className="button button--quiet" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {message ? (
        <p role={message.error ? 'alert' : 'status'} className={message.error ? 'error-text' : ''}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
