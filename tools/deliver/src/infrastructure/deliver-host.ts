// What the delivery reads of its host before anything else: its descriptive file, and the environment of the caller.
import { readFileSync } from 'node:fs';
import type { DeliverConfig } from '../domain/config.js';
import { parseDeliverConfig } from './deliver-schema.js';

/**
 * The variable by which the shell entry `./aos` hands over the XDG_CONFIG_HOME of its caller, `set:<value>` or `unset`,
 * before it gives its command the one of the run it admitted (docs/design/orchestration-fable-5-2.md §14, « Un seul
 * lieu d'écriture »): the identity of git and of the client of the forge is configured in the caller's.
 */
export const HANDED_XDG_CONFIG_HOME = 'ARCHITECT_OS_HOST_XDG_CONFIG_HOME';

/**
 * The environment from which git and the client of the forge take the names of the list: the one of the process when
 * nothing is handed over (a delivery started without `./aos`); else the same, with the XDG_CONFIG_HOME the caller of
 * `./aos` had, set, empty or absent as it was. None when what is handed over has neither form. The nested Gate separately receives its admitted paths and no forge identity.
 */
export function hostEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string | undefined>> | undefined {
  const handed = env[HANDED_XDG_CONFIG_HOME];
  if (handed === undefined) return env;
  const given: Record<string, string | undefined> = { ...env };
  delete given['XDG_CONFIG_HOME'];
  if (handed === 'unset') return given;
  if (!handed.startsWith('set:')) return undefined;
  return { ...given, XDG_CONFIG_HOME: handed.slice('set:'.length) };
}

/** The descriptive file `deliver.json`, or why it is refused. */
export function loadConfig(
  path: string,
): { ok: true; config: DeliverConfig } | { ok: false; reason: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(String(readFileSync(path)));
  } catch {
    return { ok: false, reason: 'the descriptive file cannot be read' };
  }
  return parseDeliverConfig(raw);
}
