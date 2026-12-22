import assert from 'node:assert/strict';

/** Puts `value`, written in JSON, at `path` of a parsed file: its keys and its places in a list, joined by points. */
export function putAt(file: unknown, path: string, value: string): void {
  const keys = path.split('.');
  const last = keys.pop()!;
  const holder = keys.reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], file);
  assert.ok(typeof holder === 'object' && holder !== null, `the file has no ${path}`);
  (holder as Record<string, unknown>)[last] = JSON.parse(value) as unknown;
}
