import { expect, type Page } from '@playwright/test';

interface EngineWindow {
  __engineMemories?: () => { made: number; alive: number[] };
}

/**
 * Notes every WebAssembly memory the page makes from its next load on, without
 * keeping any (weak references). Call it before opening the game.
 *
 * (Runtime.queryObjects finds them without this, but on the CI machine the page
 * now and then crashed at that call.)
 */
export async function noteEngines(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const { Memory, Instance, instantiate, instantiateStreaming } = WebAssembly;
    const noted = new WeakSet<WebAssembly.Memory>();
    const memories: WeakRef<WebAssembly.Memory>[] = [];
    const note = (value: unknown) => {
      if (!(value instanceof Memory) || noted.has(value)) return;
      noted.add(value);
      memories.push(new WeakRef(value));
    };
    const noteAll = (instance: WebAssembly.Instance) => Object.values(instance.exports).forEach(note);
    const noting = <T extends object>(constructor: T, made: (value: never) => void): T =>
      new Proxy(constructor, {
        construct(target, args) {
          const value = Reflect.construct(target as new () => object, args) as object;
          made(value as never);
          return value;
        },
      });
    WebAssembly.Memory = noting(Memory, note);
    WebAssembly.Instance = noting(Instance, noteAll);
    const later = (run: (...args: never[]) => Promise<unknown>) =>
      async function (...args: never[]) {
        const result = await run.apply(WebAssembly, args);
        noteAll(
          result instanceof Instance
            ? result
            : (result as WebAssembly.WebAssemblyInstantiatedSource).instance,
        );
        return result;
      };
    WebAssembly.instantiate = later(instantiate as never) as typeof instantiate;
    WebAssembly.instantiateStreaming = later(instantiateStreaming as never) as typeof instantiateStreaming;
    (window as EngineWindow).__engineMemories = () => ({
      made: memories.length,
      alive: memories.flatMap((memory) => (memory.deref()?.buffer.byteLength ?? 0) / 1048576 || []),
    });
  });
}

/** The WebAssembly memories the page made, and the sizes (MB) of those left after a garbage collection. */
async function engineMemories(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('HeapProfiler.collectGarbage');
  } finally {
    await cdp.detach();
  }
  return page.evaluate(() => (window as EngineWindow).__engineMemories?.() ?? { made: 0, alive: [] });
}

interface HeapSnapshot {
  snapshot: {
    meta: {
      node_fields: string[];
      node_types: [string[], ...unknown[]];
      edge_fields: string[];
      edge_types: [string[], ...unknown[]];
    };
  };
  nodes: number[];
  edges: number[];
  strings: string[];
}

/** What keeps those memories: for each, the shortest chain of references to it from the browser's roots. */
export async function memoryHolders(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  const parts: string[] = [];
  try {
    cdp.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => parts.push(chunk));
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  } finally {
    await cdp.detach();
  }
  const { snapshot, nodes, edges, strings } = JSON.parse(parts.join('')) as HeapSnapshot;
  const { node_fields, node_types, edge_fields, edge_types } = snapshot.meta;
  const [nodeSize, edgeSize] = [node_fields.length, edge_fields.length];
  const [nameAt, countAt] = [node_fields.indexOf('name'), node_fields.indexOf('edge_count')];
  const types = edge_types[0];
  const count = nodes.length / nodeSize;
  const nameOf = (node: number) => strings[nodes[node * nodeSize + nameAt]!]!.slice(0, 60);
  const typeOf = (node: number) => node_types[0][nodes[node * nodeSize]!];
  const firstEdge = new Uint32Array(count + 1);
  for (let node = 0; node < count; node++)
    firstEdge[node + 1] = firstEdge[node]! + nodes[node * nodeSize + countAt]!;
  // Breadth first, from the root (node 0); weak references keep nothing.
  const cameBy = new Int32Array(count).fill(-1);
  const cameFrom = new Int32Array(count).fill(-1);
  const queue = [0];
  for (let next = 0; next < queue.length; next++) {
    const node = queue[next]!;
    for (let edge = firstEdge[node]!; edge < firstEdge[node + 1]!; edge++) {
      const to = edges[edge * edgeSize + 2]! / nodeSize;
      if (types[edges[edge * edgeSize]!] === 'weak' || to === 0 || cameBy[to] !== -1) continue;
      cameBy[to] = edge;
      cameFrom[to] = node;
      queue.push(to);
    }
  }
  const edgeName = (edge: number) => {
    const type = types[edges[edge * edgeSize]!]!;
    const name = edges[edge * edgeSize + 1]!;
    return type === 'element' || type === 'hidden' ? `[${name}]` : `.${strings[name]!.slice(0, 80)}`;
  };
  return (
    queue
      // (Its class goes by the same name, as a function, and is there on every page.)
      .filter((node) => nameOf(node) === 'Memory' && typeOf(node) === 'object')
      .map((memory) => {
        const chain: string[] = [];
        for (let node = memory; node > 0; node = cameFrom[node]!)
          chain.unshift(`${edgeName(cameBy[node]!)} → ${nameOf(node)}`);
        return chain.join('\n  ');
      })
  );
}

/** Leaving a game must free its engine: a phone has no room for a second one. (After noteEngines.) */
export async function expectNoEngineLeft(page: Page): Promise<void> {
  const left = Date.now();
  let told = false;
  let onCrash = () => {};
  // (The browser answers nothing for a page that is gone, so the question would only time out.)
  const crash = new Promise<never>((_, reject) => {
    onCrash = () => reject(new Error('The page crashed after leaving the game.'));
    page.on('crash', onCrash);
  });
  const freed = expect
    .poll(
      async () => {
        const { made, alive } = await engineMemories(page);
        expect(made, 'the engines this page has had').toBeGreaterThan(0);
        // It takes a second or two. Later than that, say what it waits for, also if it goes after all.
        if (alive.length > 0 && !told && Date.now() - left > 5_000) {
          told = true;
          // (The page holds a game's lock until the game has stopped.)
          const stopping = await page.evaluate(async () =>
            (await navigator.locks.query()).held?.map(({ name }) => name),
          );
          console.log(
            `The engine is still there after 5 s; locks held: ${JSON.stringify(stopping)}. It is kept by:\n` +
              (await memoryHolders(page)).map((chain) => `  ${chain}`).join('\n\n'),
          );
        }
        return alive;
      },
      { timeout: 30_000 },
    )
    .toEqual([]);
  try {
    await Promise.race([freed, crash]);
    if (told) console.log(`The engine went after ${((Date.now() - left) / 1000).toFixed(1)} s.`);
  } finally {
    freed.catch(() => {});
    page.off('crash', onCrash);
  }
}
