// How the programs read what GitHub, the verifier and the event answer: untrusted JSON, read field by field. A field of
// something that is not an object, a required key that is absent, or a list that is not one, is a ShapeError: the
// program fails, it never waits on an answer whose form it does not read.
import { ShapeError } from '#workflow-programs/domain/refusal.js';

export type Fields = Readonly<Record<string, unknown>>;

export const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The field `key` of an object, or `fallback` when the object has no such key; anything but an object is refused. */
export function get(value: unknown, key: string, fallback?: unknown): unknown {
  if (!isRecord(value)) throw new ShapeError(`the field ${key} of an answer that is not an object`);
  return Object.hasOwn(value, key) ? value[key] : fallback;
}

/** The field `key` of an object, which must hold it. */
export function item(value: unknown, key: string): unknown {
  if (!isRecord(value) || !Object.hasOwn(value, key))
    throw new ShapeError(`an answer without the field ${key}`);
  return value[key];
}

/**
 * The full name of the repository an object holds under `key`; none when it holds none. GitHub answers null there once
 * the repository, a fork, is deleted, and anyone can delete the fork of a pull request that holds our commit.
 */
export const repositoryName = (value: unknown, key: string): unknown =>
  get(get(value, key) ?? {}, 'full_name');

/** A list, as it is; anything else is refused. */
export function list(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw new ShapeError('an answer that is not a list');
  return value;
}

/** A whole number: GitHub's identifiers, attempts and counts, never a boolean, a fraction or one past 2^53. */
export const isInteger = (value: unknown): value is number => Number.isSafeInteger(value);

export const isPositive = (value: unknown): value is number => isInteger(value) && value > 0;

/** Python's falsehood of a JSON value: null or absent, false, 0, the empty text, list and object. */
export const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  value === 0 ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  (isRecord(value) && Object.keys(value).length === 0);

/** The bytes Python's `json.dumps(value, sort_keys=True, separators=(",", ":"))` writes for ASCII values. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Whether two JSON values are equal: the same bytes once their fields are in one order. */
export const same = (left: unknown, right: unknown): boolean => canonical(left) === canonical(right);

/** What Python's `str()` prints of a JSON value a program names in a line of its log. */
export function show(value: unknown): string {
  if (value === null || value === undefined) return 'None';
  if (value === true) return 'True';
  if (value === false) return 'False';
  return typeof value === 'string' ? value : JSON.stringify(value);
}
