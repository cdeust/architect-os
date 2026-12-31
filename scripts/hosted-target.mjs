// @ts-check
// What the hosted jobs know of the repository they work on, read once (docs/design/journal/510.md): where its checkout is,
// which description admits its changes, the branch it delivers to and the application that opens its pull requests.
import './require-run.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hostedTarget, parseLoopTarget } from '../packages/sandbox/dist/src/delivery-target.js';

/** The launcher: the checkout that holds this file. */
export const launcher = resolve(import.meta.dirname, '..');

/**
 * The checkout and the description of the target. A script started in the launcher works on the checkout it is started in.
 * @param {NodeJS.ProcessEnv} env
 */
export function targetPlace(env = process.env) {
  const { foreign, root = process.cwd(), file } = hostedTarget(env);
  return { foreign, root, path: resolve(launcher, file) };
}

/**
 * The target of this job, or the refusal of a description that is absent, broken or of another repository.
 * @param {NodeJS.ProcessEnv} env
 */
export function jobTarget(env = process.env) {
  const place = targetPlace(env);
  let raw;
  try {
    raw = JSON.parse(readFileSync(place.path, 'utf8'));
  } catch {
    // Absent or not JSON: the schema refuses it below.
  }
  const target = parseLoopTarget(raw, place.foreign);
  if (!target.ok || (env.GITHUB_REPOSITORY ?? target.repository) !== target.repository)
    throw Error('HOSTED_TARGET_INVALID');
  const { repository, destination, identity, prepare } = target;
  return {
    ...place,
    repository,
    destination,
    ref: 'refs/heads/' + destination,
    address: 'https://github.com/' + repository,
    application: identity === 'operator' ? undefined : identity.app,
    prepare,
  };
}
