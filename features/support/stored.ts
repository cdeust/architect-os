import assert from 'node:assert/strict';
import type { ArchitectWorld } from './world.js';

/** The value a step stored under `key`; a missing one means the Given/When steps are in the wrong order. */
export function stored<T>(world: ArchitectWorld, key: string): T {
  const value = world.state[key];
  assert.notEqual(value, undefined, `nothing stored under "${key}": a previous step is missing`);
  return value as T;
}
