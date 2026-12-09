import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requirePrivateOutputs } from '../../tools/plan/src/infrastructure/private-output.js';
import { Given, Then, When, stored } from './helpers.js';

interface Place {
  base: string;
  directory: string;
}

Given('a private directory in a temporary directory of its own', function () {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'acl-output-'));
  const directory = join(base, 'private');
  mkdirSync(directory, { mode: 0o700 });
  chmodSync(directory, 0o700);
  // Left a plain private directory, the check accepts it: the refusal below comes from the access list alone.
  requirePrivateOutputs('OUTPUT', [join(directory, 'specimens.json')]);
  this.state['aclPlace'] = { base, directory } satisfies Place;
  this.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
});

When(
  'an access list that lets another account write is given to the {word} directory',
  function (place: string) {
    const { base, directory } = stored<Place>(this, 'aclPlace');
    const target = place === 'private' ? directory : base;
    const granted =
      process.platform === 'darwin'
        ? spawnSync('/bin/chmod', ['+a', 'everyone allow list,search,add_file,delete_child', target])
        : spawnSync('setfacl', ['-m', 'u:nobody:rwx', target]);
    assert.equal(granted.status, 0, `the access list was not set: ${String(granted.stderr)}`);
  },
);

Then('the check of the private output refuses it as opening the directory to another account', function () {
  const { directory } = stored<Place>(this, 'aclPlace');
  assert.throws(
    () => requirePrivateOutputs('OUTPUT', [join(directory, 'specimens.json')]),
    /an access list lets another account into a private output/,
  );
});
