// @ts-check
// The publisher and Build use the same origin. Fetch an object without moving a local or tracking ref.

/** @param {string} address the repository of the job @param {string} sha */
export function fetchRevision(address, sha) {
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
