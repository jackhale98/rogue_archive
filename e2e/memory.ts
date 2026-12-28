import type { Page } from '@playwright/test';

/** The sizes (MB) of the WebAssembly memories the page still holds, after a garbage collection. Chromium only. */
export async function engineMemories(page: Page): Promise<number[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.collectGarbage');
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'WebAssembly.Memory.prototype' });
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId! });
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
