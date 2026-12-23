// @ts-check
// The publisher and Build use the same origin. Fetch an object without moving a local or tracking ref.
export const address = 'https://github.com/cdeust/architect-os';

/**
 * A fetch ends by itself when the forge sends nothing for a minute, and lasts as long as it needs while bytes arrive: a
 * large repository is not a failure.
 * source: https://git-scm.com/docs/git-config, http.lowSpeedLimit and http.lowSpeedTime
 */
export const whileBytesArrive = { GIT_HTTP_LOW_SPEED_LIMIT: '1', GIT_HTTP_LOW_SPEED_TIME: '60' };

/** @param {string} sha */
export function fetchRevision(sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('STAGE_REVISION_INVALID');
  return [
    'fetch',
    '--no-tags',
    '--no-recurse-submodules',
    '--no-write-fetch-head',
    '--no-auto-maintenance',
    '--refmap=',
    address,
    sha,
  ];
}
