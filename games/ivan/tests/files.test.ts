// SPDX-License-Identifier: GPL-2.0-or-later
import { beforeEach, describe, expect, it } from 'vitest';
import { USER_DIR, UserFiles, isUserFile, type EngineFS } from '../adapter/files.ts';

/** As much of a file system as UserFiles uses. */
class FakeFS implements EngineFS {
  readonly dirs = new Set<string>();
  readonly files = new Map<string, { bytes: Uint8Array; mtime: number }>();
  clock = 1000;

  mkdirTree(path: string) {
    for (let at = path; at; at = at.slice(0, at.lastIndexOf('/'))) this.dirs.add(at);
  }
  readdir(path: string) {
    const dir = path.replace(/\/$/, '');
    const inside = [...this.dirs, ...this.files.keys()].filter(
      (entry) => entry.slice(0, entry.lastIndexOf('/')) === dir,
    );
    return ['.', '..', ...inside.map((entry) => entry.slice(dir.length + 1))];
  }
  stat(path: string) {
    const file = this.files.get(path);
    return { mode: file ? 0 : 1, size: file?.bytes.length ?? 0, mtime: new Date(file?.mtime ?? 0) };
  }
  isDir(mode: number) {
    return mode === 1;
  }
  readFile(path: string) {
    return this.files.get(path)!.bytes;
  }
  writeFile(path: string, bytes: Uint8Array) {
    this.files.set(path, { bytes, mtime: this.clock });
  }
  utime(path: string, _atime: number, mtime: number) {
    this.files.get(path)!.mtime = mtime;
  }
}

let fs: FakeFS;
let files: UserFiles;
const bytes = (...values: number[]) => new Uint8Array(values);
const write = (name: string, value: Uint8Array) => fs.writeFile(`${USER_DIR}/${name}`, value);

beforeEach(() => {
  fs = new FakeFS();
  files = new UserFiles(fs);
  fs.mkdirTree(`${USER_DIR}/Save`);
});

describe('what the game wrote', () => {
  it('is given once, with its directory', () => {
    write('ivan.conf', bytes(1));
    write('Save/Ada.sav', bytes(2, 3));
    const { written, removed } = files.changes(2000);
    expect([...written.keys()].sort()).toEqual(['Save/Ada.sav', 'ivan.conf']);
    expect(written.get('Save/Ada.sav')).toEqual({ bytes: bytes(2, 3), modifiedAt: 1000 });
    expect(removed).toEqual([]);
    expect(files.changes(2000).written.size).toBe(0);
  });

  it('in the same millisecond, with the same size, is not missed', () => {
    write('ivan.conf', bytes(1));
    files.changes(1000);
    write('ivan.conf', bytes(2));
    expect(files.changes(1000).written.get('ivan.conf')!.bytes).toEqual(bytes(2));
  });

  it('and removed is told, and told again if storing failed', () => {
    write('Save/Ada.sav', bytes(1));
    write('ivan.conf', bytes(1));
    files.changes(2000);
    fs.files.delete(`${USER_DIR}/Save/Ada.sav`);
    const { removed } = files.changes(2000);
    expect(removed).toEqual(['Save/Ada.sav']);
    files.forget(removed);
    const again = files.changes(2000);
    expect(again.removed).toEqual(['Save/Ada.sav']);
    expect([...again.written.keys()]).toEqual(['ivan.conf']);
  });
});

it('files from the storage are there with their dates, and not stored again', () => {
  files.install(new Map([['Save/Ben.AutoSave.sav', { bytes: bytes(1, 2), modifiedAt: 500 }]]));
  expect(fs.stat(`${USER_DIR}/Save/Ben.AutoSave.sav`)).toMatchObject({ size: 2, mtime: new Date(500) });
  expect(files.changes(2000).written.size).toBe(0);
});

it('an import takes the game’s own files only', () => {
  for (const name of [
    'Save/Ada_20261229_031500.sav',
    'Save/Ada_20261229_031500.AutoSave.wm',
    'Save/Ada_20261229_031500.30',
    'Bones/bon130',
    'ivan.conf',
    'ivan-highscore.scores',
    '.QuestionHistory_What_is_your_name.txt',
  ])
    expect(isUserFile(name), name).toBe(true);
  for (const name of ['../ivan.conf', 'Save/../../x.sav', 'Save/Ada.exe', '/etc/passwd', 'Script/char.dat'])
    expect(isUserFile(name), name).toBe(false);
});
