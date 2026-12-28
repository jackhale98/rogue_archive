import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';

/** The sizes (MB) of the WebAssembly memories the page still holds, after a garbage collection. Chromium only. */
export async function engineMemories(page: Page, step = { now: '' }): Promise<number[]> {
  step.now = 'a session';
  const cdp = await page.context().newCDPSession(page);
  try {
    step.now = 'HeapProfiler.enable';
    await cdp.send('HeapProfiler.enable');
    step.now = 'HeapProfiler.collectGarbage';
    await cdp.send('HeapProfiler.collectGarbage');
    step.now = 'Runtime.queryObjects';
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'WebAssembly.Memory.prototype' });
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId! });
    step.now = 'Runtime.callFunctionOn';
    const sizes = await cdp.send('Runtime.callFunctionOn', {
      objectId: objects.objectId!,
      functionDeclaration: 'function () { return this.map((memory) => memory.buffer.byteLength / 1048576); }',
      returnByValue: true,
    });
    await cdp.send('Runtime.releaseObject', { objectId: objects.objectId! });
    return sizes.result.value as number[];
  } finally {
    await cdp.detach();
  }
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

/** What the browser is at while the page does not answer: the threads of the page's and the graphics process. */
async function stuckReport(page: Page): Promise<string> {
  const browser = await page.context().browser()!.newBrowserCDPSession();
  try {
    const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
    return processInfo
      .filter(({ type }) => /renderer|gpu/i.test(type))
      .map(({ type, id }) => {
        const threads = execFileSync('ps', ['-L', '-p', String(id), '-o', 'tid,time,stat,wchan:24,comm'])
          .toString()
          .trimEnd();
        return `${type} ${id}\n${threads}`;
      })
      .join('\n');
  } finally {
    await browser.detach();
  }
}

/** Leaving a game must free its engine: a phone has no room for a second one. */
export async function expectNoEngineLeft(page: Page): Promise<void> {
  const left = Date.now();
  const seconds = () => ((Date.now() - left) / 1000).toFixed(1);
  let told = false;
  let asked = left;
  const step = { now: '' };
  const watch = setInterval(() => {
    if (Date.now() - asked < 4_000) return;
    void stuckReport(page)
      .then((report) => console.log(`No answer from the page at ${seconds()} s to "${step.now}"\n${report}`))
      .catch((error: unknown) => console.log(`No answer from the page at ${seconds()} s`, error));
  }, 5_000);
  try {
    await expect
      .poll(
        async () => {
          asked = Date.now();
          const memories = await engineMemories(page, step);
          // It takes a second or two. Later than that, say what it waits for, also if it goes after all.
          if (memories.length > 0 && !told && Date.now() - left > 5_000) {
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
          asked = Infinity;
          return memories;
        },
        { timeout: 30_000 },
      )
      .toEqual([]);
    if (Date.now() - left > 5_000) console.log(`The engine went after ${seconds()} s.`);
  } finally {
    clearInterval(watch);
  }
}
