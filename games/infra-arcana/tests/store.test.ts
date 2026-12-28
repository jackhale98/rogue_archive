import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { LEVEL_FORMAT, Store, type EngineFiles, type Level } from '../adapter/store.ts';

const bytes = (...values: number[]) => new Uint8Array(values);
const level = (ticks: number, buildId = 'one'): Level => ({
  memory: 4,
  used: 2,
  asyncify: 1,
  stack: 1,
  format: LEVEL_FORMAT,
  buildId,
  ticks,
  savedAt: ticks,
});
const engine: EngineFiles = { glue: bytes(1), wasm: bytes(2), data: bytes(3) };

let factory: IDBFactory;
let store: Store;
beforeEach(async () => {
  factory = new IDBFactory();
  store = await Store.open('test', factory);
});

describe('what the browser keeps', () => {
  it('is empty at first', async () => {
    expect(await store.files()).toEqual(new Map());
    expect(await store.level()).toBeNull();
    expect(await store.pages()).toEqual([]);
    expect(await store.engine('one')).toBeNull();
  });

  it('is the game’s files as they were written last', async () => {
    const file = (...values: number[]) => ({ bytes: bytes(...values), modifiedAt: values.length });
    await store.commit({
      written: new Map([
        ['save', file(1)],
        ['highscores', file(2)],
      ]),
    });
    await store.commit({ written: new Map([['save', file(3, 4)]]), removed: ['highscores'] });
    expect(await store.files()).toEqual(new Map([['save', file(3, 4)]]));
  });

  it('is the level in progress, page by page, and its engine', async () => {
    await store.commit({
      level: {
        level: level(1),
        pages: [
          [0, bytes(1)],
          [7, bytes(2)],
        ],
        whole: true,
      },
      engine: { buildId: 'one', files: engine },
    });
    await store.commit({ level: { level: level(2), pages: [[7, bytes(9)]], whole: false } });
    expect(await store.level()).toEqual(level(2));
    expect(await store.pages()).toEqual([
      [0, bytes(1)],
      [7, bytes(9)],
    ]);
    expect(await store.engine('one')).toEqual(engine);
    expect(await store.engine('two')).toBeNull();
  });

  it('has nothing left of an old level when a new one starts, or when it is over', async () => {
    await store.commit({
      level: {
        level: level(1),
        pages: [
          [0, bytes(1)],
          [7, bytes(2)],
        ],
        whole: true,
      },
      engine: { buildId: 'one', files: engine },
    });
    await store.commit({
      level: { level: level(5, 'two'), pages: [[3, bytes(3)]], whole: true },
      engine: { buildId: 'two', files: engine },
    });
    expect(await store.pages()).toEqual([[3, bytes(3)]]);
    expect(await store.engine('one')).toBeNull();
    await store.commit({ level: null });
    expect(await store.level()).toBeNull();
    expect(await store.pages()).toEqual([]);
    expect(await store.engine('two')).toBeNull();
  });

  it('counts how often a level was taken up in vain', async () => {
    await store.commit({ level: { level: level(1), pages: [], whole: true } });
    expect(await store.countAttempt()).toBe(1);
    expect(await store.countAttempt()).toBe(2);
    await store.forgetAttempts();
    expect(await store.countAttempt()).toBe(1);
    expect(await store.level()).not.toBeNull();
    expect(await store.level()).toEqual(level(1));
    await store.commit({ level: { level: level(2), pages: [], whole: false } });
    expect(await store.countAttempt()).toBe(1);
  });

  it('is all of a change or none of it', async () => {
    await store.commit({ written: new Map([['save', { bytes: bytes(1), modifiedAt: 1 }]]) });
    const cannotBeStored = { ...level(1), savedAt: (() => 1) as unknown as number };
    await expect(
      store.commit({
        written: new Map([['save', { bytes: bytes(2), modifiedAt: 2 }]]),
        level: { level: cannotBeStored, pages: [], whole: true },
      }),
    ).rejects.toThrow();
    expect((await store.files()).get('save')).toEqual({ bytes: bytes(1), modifiedAt: 1 });
    expect(await store.level()).toBeNull();
  });

  it('does not stand in the way when the site’s data is cleared', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = factory.deleteDatabase('test');
      request.onsuccess = () => resolve();
      request.onblocked = () => reject(new Error('blocked'));
    });
  });
});
