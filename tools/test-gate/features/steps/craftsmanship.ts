import assert from 'node:assert/strict';
import { CRAFTSMANSHIP_FILES, writeJudgedPaths } from '../../src/infrastructure/craftsmanship.js';
import { Workspace } from '../../src/infrastructure/workspace.js';
import { Then, When, names, repository } from './repository.js';

// The files of a change that the craftsmanship checker judges (craftsmanship.feature), listed in process. One
// definition serves Given and When: Cucumber matches a step by its text, whatever its keyword.

function listFiles(this: Parameters<typeof repository>[0]): void {
  const repo = repository(this);
  repo.output = '';
  repo.exitCode = writeJudgedPaths(repo.dir, new Workspace(repo.dir), {
    write: (text: string) => {
      repo.output += text;
      return true;
    },
  });
}

When('the craftsmanship lists the files of the change', listFiles);

Then('the files of the change are {string}', function (expected: string) {
  const repo = repository(this);
  assert.equal(
    repo.read(CRAFTSMANSHIP_FILES),
    names(expected)
      .map((path) => `${path}\0`)
      .join(''),
  );
});

Then('no list of the files of the change is left', function () {
  assert.equal(repository(this).exists(CRAFTSMANSHIP_FILES), false);
});
