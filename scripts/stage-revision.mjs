// @ts-check
// The publisher and Build use the same origin. Fetch an object without moving a local or tracking ref.
export const address = 'https://github.com/cdeust/architect-os';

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
