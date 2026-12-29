// SPDX-License-Identifier: AGPL-3.0-or-later
export const DIST: string;
export function loadFiles(dir?: string): Promise<{ create: unknown; wasm: Buffer; data: Buffer }>;
export function createEngine(
  files: unknown,
  options: { host: object; files?: Record<string, Uint8Array>; log?: (text: string) => void },
): Promise<unknown>;
export function screenText(ops: Uint8Array, info: Int32Array): string[];
export function mapText(ops: Uint8Array, width: number, height: number): string[];
