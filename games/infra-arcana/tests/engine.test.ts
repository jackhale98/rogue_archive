import { describe, expect, it } from 'vitest';
import { PAGE_SIZE, Shadow, USER, UserFiles, restore, type EngineModule } from '../adapter/engine.ts';
import { packLevel, unpackLevel } from '../adapter/level-file.ts';
import { LEVEL_FORMAT, type Level } from '../adapter/store.ts';

/** What the adapter needs of an engine: memory, two numbers, and files. */
function engine(pages: number, used = pages) {
  let break_ = used * PAGE_SIZE - 100;
  let stack = 500;
  const files = new Map<string, { bytes: Uint8Array; mtime: number }>();
  const module = {
    HEAPU8: new Uint8Array(pages * PAGE_SIZE),
    Asyncify: { currData: null as number | null },
    stackSave: () => stack,
    stackRestore: (value: number) => void (stack = value),
    growMemory(size: number) {
      const larger = new Uint8Array(size);
      larger.set(this.HEAPU8);
      this.HEAPU8 = larger;
    },
    _sbrk: () => break_,
    callMain: () => 0,
    FS: {
      chdir: () => {},
      mkdirTree: () => {},
      readdir: () => ['.', '..', ...files.keys()],
      stat: (path: string) => {
        const file = files.get(path.slice(USER.length + 1))!;
        return { mode: 1, size: file.bytes.length, mtime: file.mtime };
      },
      isFile: (mode: number) => mode === 1,
      readFile: (path: string) => files.get(path.slice(USER.length + 1))!.bytes.slice(),
      writeFile: (path: string, bytes: Uint8Array) =>
        void files.set(path.slice(USER.length + 1), { bytes, mtime: files.size + 1 }),
      unlink: (path: string) => void files.delete(path.slice(USER.length + 1)),
    },
  };
  return {
    module: module as EngineModule & typeof module,
    files,
    use: (n: number) => (break_ = n * PAGE_SIZE),
  };
}

describe('a level in progress', () => {
  it('is all of the memory at first, and what changed after that', () => {
    const { module } = engine(8, 6);
    module.Asyncify.currData = 4242;
    module.HEAPU8[10] = 1;
    module.HEAPU8[3 * PAGE_SIZE] = 2;
    const shadow = new Shadow();
    const first = shadow.capture(module);
    expect(first.pages.map(([index]) => index)).toEqual([0, 3]);
    expect(first.state).toEqual({ memory: 8 * PAGE_SIZE, used: 6 * PAGE_SIZE, asyncify: 4242, stack: 500 });
    expect(shadow.capture(module).pages).toEqual([]);
    module.HEAPU8[3 * PAGE_SIZE] = 0;
    // Back to nothing is a change as well.
    expect(shadow.capture(module).pages.map(([index]) => index)).toEqual([3]);
  });

  it('cannot be taken from an engine that is not waiting', () => {
    expect(() => new Shadow().capture(engine(2).module)).toThrow(/not waiting/);
  });

  it('is taken over by a new engine, with nothing left of that one', () => {
    const old = engine(4, 3);
    old.module.Asyncify.currData = 77;
    old.module.HEAPU8.set([1, 2, 3], PAGE_SIZE);
    const { state, pages } = new Shadow().capture(old.module);
    const next = engine(2, 2);
    next.module.HEAPU8.fill(9);
    restore(next.module, state, pages);
    expect(next.module.HEAPU8).toHaveLength(4 * PAGE_SIZE);
    expect([...next.module.HEAPU8.subarray(PAGE_SIZE, PAGE_SIZE + 4)]).toEqual([1, 2, 3, 0]);
    expect(next.module.HEAPU8[0]).toBe(0);
    expect(next.module.Asyncify.currData).toBe(77);
    expect(next.module.stackSave()).toBe(500);
    // From here on, only what changes is stored.
    const shadow = new Shadow();
    shadow.adopt(next.module, state);
    next.use(3);
    next.module.HEAPU8[5] = 1;
    expect(shadow.capture(next.module).pages.map(([index]) => index)).toEqual([0]);
  });
});

describe('the game’s own files', () => {
  it('are reported when written, and when gone', () => {
    const { module, files } = engine(1);
    const user = new UserFiles();
    user.install(module, new Map([['config.ini', { bytes: new Uint8Array([1]), modifiedAt: 5 }]]));
    expect(user.changes(module)).toEqual({ written: new Map(), removed: [] });
    files.set('save', { bytes: new Uint8Array([1, 2]), mtime: 99 });
    expect([...user.changes(module).written.keys()]).toEqual(['save']);
    files.set('save', { bytes: new Uint8Array([3, 4]), mtime: 100 });
    expect(user.changes(module).written.get('save')).toEqual({
      bytes: new Uint8Array([3, 4]),
      modifiedAt: 100,
    });
    files.delete('save');
    expect(user.changes(module)).toEqual({ written: new Map(), removed: ['save'] });
  });
});

describe('the file of a level in progress', () => {
  const level: Level = {
    memory: 8 * PAGE_SIZE,
    used: 6 * PAGE_SIZE,
    asyncify: 10,
    stack: 20,
    format: LEVEL_FORMAT,
    buildId: 'abc',
    ticks: 1234,
    savedAt: 5,
  };
  const pages = [
    [0, new Uint8Array(PAGE_SIZE).fill(1)],
    [5, new Uint8Array(PAGE_SIZE).fill(7)],
  ] as const;

  it('gives back what went in', async () => {
    const packed = await packLevel(level, pages);
    expect(packed.length).toBeLessThan(1000);
    expect(await unpackLevel(packed)).toEqual({ level, pages });
  });

  it('is refused when it is damaged or says what cannot be', async () => {
    const packed = await packLevel(level, pages);
    await expect(unpackLevel(packed.subarray(0, packed.length - 20))).rejects.toThrow(/damaged/);
    await expect(unpackLevel(new Uint8Array([1, 2, 3]))).rejects.toThrow(/damaged/);
    for (const wrong of [
      { used: 9 * PAGE_SIZE },
      { stack: -1 },
      { buildId: 3 },
      { memory: 2 ** 40, used: 0 },
    ])
      await expect(unpackLevel(await packLevel({ ...level, ...wrong } as Level, pages))).rejects.toThrow(
        /damaged/,
      );
    await expect(unpackLevel(await packLevel(level, [[8, new Uint8Array(PAGE_SIZE)]]))).rejects.toThrow(
      /damaged/,
    );
  });
});
