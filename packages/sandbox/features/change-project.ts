// A project of one package that the checks of a change can play (src/change-check.ts): its entry `aos` stands for the one
// of this repository, and its steps do what a scenario asks of them. Shared by the scenarios of the checks and by those of
// the hosted Build.
export const CHANGE_PROJECT: Readonly<Record<string, string>> = {
  'package.json': '{ "name": "fixture", "type": "module", "workspaces": ["packages/core"] }',
  // The entry of the repository: it starts a program only under the runtime root it is given.
  aos: `#!/bin/sh
root=$ARCHITECT_OS_RUNTIME_ROOT/.architect-os-runtime-root
[ "$(cat "$root")" = 'architect-os-runtime-root/v2
environment=hosted-runner' ] || { echo 'aos: THE_ROOT' >&2; exit 2; }
[ "$(ls -ld "$ARCHITECT_OS_RUNTIME_ROOT" | cut -c 1-10)" = drwx------ ] || { echo 'aos: THE_MODE' >&2; exit 2; }
[ "$1" = -- ] || { echo 'aos: USAGE' >&2; exit 2; }
shift
exec "$@"
`,
  '.gitignore': 'node_modules\ndist\n*.tsbuildinfo\n',
  'cucumber.mjs': `export default {};
export const replay = { import: ['features/steps/**/*.mjs', 'packages/*/features/steps/**/*.mjs'] };
`,
  'tsconfig.json': '{ "files": [], "references": [{ "path": "packages/core" }] }',
  'packages/core/package.json': '{ "name": "@fixture/core", "type": "module", "exports": "./dist/index.js" }',
  'packages/core/tsconfig.json': `{
  "compilerOptions": {
    "composite": true, "rootDir": "src", "outDir": "dist", "strict": true, "types": [],
    "module": "NodeNext", "target": "ES2023", "lib": ["ES2023"]
  },
  "include": ["src"]
}`,
  'packages/core/src/index.ts': 'export const answer: number = 41;\n',
  'features/steps/answer.mjs': `import { existsSync, fstatSync, writeFileSync } from 'node:fs';
import { Given, Then } from '@cucumber/cucumber';
import { answer } from '@fixture/core';
const fail = (text) => { const error = new Error(text); error.stack = text; throw error; };
const isFirst = () => {
  const mark = process.env.ARCHITECT_OS_RUNTIME_ROOT + '/played';
  if (existsSync(mark)) return false;
  writeFileSync(mark, '');
  return true;
};
const kill = (signal) => process.kill(process.pid, signal);
Given('nothing', () => {});
Given('the document', (_text) => {});
Given('the table', (_table) => {});
Given('a step that skips itself', () => 'skipped');
Given('a step that fails with', (text) => fail(text));
Given('a step that fails in its folder', () => fail('Error in ' + process.cwd() + '/features'));
Given('a step that fails with its folder alone', () => fail('the folder is ' + process.cwd()));
Given('a step that fails the first time', () => { if (isFirst()) fail('the first time'); });
Given('a runner that has nothing to read', () => fstatSync(0).isCharacterDevice() || fail('it has something to read'));
Then('the runner goes on when the answer is {int}', (wanted) => { if (answer !== wanted) process.exit(4); });
Given('a step that skips itself when the answer is {int}', (wanted) => (answer === wanted ? 'skipped' : undefined));
Given('a step that ends the runner with {int}', (code) => process.exit(code));
Given('a step that has no memory left', () => process.abort());
// The harness says of this one that the limit ended it (features/steps/change-check.ts).
Given('a step the limit stops', () => kill('SIGUSR2'));
Given('a step the machine stops', () => kill('SIGKILL'));
Given('a step the machine stops the first time', () => { if (isFirst()) kill('SIGKILL'); });
Given('a step the machine stops when the answer is {int}', (wanted) => { if (answer === wanted) kill('SIGKILL'); });
Then('the answer is {int}', (wanted) => { if (answer !== wanted) fail('the answer is ' + answer); });
`,
};
