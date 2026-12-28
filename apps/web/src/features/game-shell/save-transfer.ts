import type { CatalogGame } from '@rogue-archive/catalog';
import type { GameAdapter, SaveFile } from '@rogue-archive/game-api';
import { SAVE_ARCHIVE_EXTENSION, encodeSaveArchive } from '@rogue-archive/game-storage';
import { isInstalledApp } from '../../app/durable-storage.ts';
import type { LoadedRuntime } from './runtime.ts';

/** A game that crashed may never answer. */
const EXPORT_MS = 30_000;

function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

/**
 * Hands a file to the player. In an app on the Home Screen a download has
 * nowhere to go on some phones, so the share sheet ("Save to Files"...) is
 * used there when the browser can share files. False if the player closed it.
 */
export async function giveFile(
  bytes: Uint8Array,
  filename: string,
  type = 'application/json',
): Promise<boolean> {
  const content = bytes as Uint8Array<ArrayBuffer>;
  if (isInstalledApp() && typeof navigator.canShare === 'function') {
    const file = new File([content], filename, { type });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return true;
      } catch (error) {
        if ((error as Error | null)?.name === 'AbortError') return false;
        // Not allowed (any more): download it instead.
      }
    }
  }
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

function listed(paths: readonly string[]): string {
  const shown = paths.slice(0, 4).join(', ');
  return paths.length > 4 ? `${shown} and ${paths.length - 4} more` : shown;
}

/** Exports every saved file as one `.roguearchive`; resolves to what to tell the player. */
export async function exportSaves(
  game: CatalogGame,
  adapter: GameAdapter,
  runtime: LoadedRuntime,
): Promise<string> {
  if (!adapter.exportSaves) throw new Error('This game does not support save export.');
  const files = await within(
    adapter.exportSaves(),
    EXPORT_MS,
    'The game did not hand over its saves. They are still in this browser: reload the page and export them from the game’s menu.',
  );
  if (files.length === 0) return 'There are no saved files to export yet.';
  const bytes = await encodeSaveArchive(
    {
      gameId: game.id,
      gameVersion: game.version ?? 'unknown',
      sourceRevision: game.sourceRevision ?? 'unknown',
      portBuildId: runtime.manifest.buildId,
    },
    files,
  );
  const date = new Date().toISOString().slice(0, 10);
  const given = await giveFile(bytes, `${game.id}-saves-${date}${SAVE_ARCHIVE_EXTENSION}`);
  if (!given) return 'Nothing was exported.';
  return `Exported ${files.length} ${files.length === 1 ? 'file' : 'files'}: ${listed(files.map((file) => file.path))}.`;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** Files here that importing `files` would overwrite with something else. */
export async function replacedFiles(adapter: GameAdapter, files: readonly SaveFile[]): Promise<string[]> {
  if (!adapter.exportSaves) return [];
  const here = new Map((await adapter.exportSaves()).map((file) => [file.path, file.bytes]));
  return files
    .filter((file) => {
      const current = here.get(file.path);
      return (
        current !== undefined &&
        (adapter.replacesOnImport?.(file.path) ?? true) &&
        !sameBytes(current, file.bytes)
      );
    })
    .map((file) => file.path);
}
