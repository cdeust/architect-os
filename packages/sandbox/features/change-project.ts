// A project of one package that the checks of a change can play (src/change-check.ts): its entry `aos` stands for the one
// of this repository, and its steps do what a scenario asks of them. Shared by the scenarios of the checks and by those of
// the hosted Build.
export const CHANGE_PROJECT: Readonly<Record<string, string>> = {
  'package.json': '{ "name": "fixture", "type": "module", "workspaces": ["packages/core"] }',
  // The entry of the repository: it starts a program only under the runtime root it is given.
  aos: `#!/bin/sh
root=$ARCHITECT_OS_RUNTIME_ROOT/.architect-os-runtime-root
[ "$(cat "$root")" = 'architect-os-runtime-root/v2
environment=hosted-runner' ] || exit 2
[ "$(ls -ld "$ARCHITECT_OS_RUNTIME_ROOT" | cut -c 1-10)" = drwx------ ] || exit 2
[ "$1" = -- ] || exit 2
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
  'features/steps/answer.mjs': `import { existsSync, fstatSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { Given, Then } from '@cucumber/cucumber';
import { answer } from '@fixture/core';
const fail = (text) => { const error = new Error(text); error.stack = text; throw error; };
// What the runner wrote so far, once it has said that this step started: a process that ends loses the rest.
const said = async () => {
  const file = process.argv.find((word) => word.startsWith('message:')).slice(8);
  while (!readFileSync(file, 'utf8').trimEnd().split('\\n').at(-1).includes('"testStepStarted"')) await setTimeout(5);
};
Given('nothing', () => {});
Given('the document', (_text) => {});
Given('the table', (_table) => {});
Given('a step that skips itself', () => 'skipped');
Given('a step that fails with', (text) => fail(text));
Given('a step that fails in its folder', () => fail('Error in ' + process.cwd() + '/features'));
Given('a step that fails the first time', () => {
  const mark = process.env.ARCHITECT_OS_RUNTIME_ROOT + '/played';
  if (existsSync(mark)) return;
  writeFileSync(mark, '');
  fail('the first time');
});
Given('a runner that has nothing to read', () => fstatSync(0).isCharacterDevice() || fail('it has something to read'));
Then('the runner goes on when the answer is {int}', async (wanted) => {
  if (answer !== wanted) { await said(); process.exit(4); }
});
Given('a step that ends the runner with {int}', async (code) => { await said(); process.exit(code); });
Given('a step the limit stops', async () => { await said(); process.kill(process.pid, 'SIGKILL'); });
Then('the answer is {int}', (wanted) => { if (answer !== wanted) fail('the answer is ' + answer); });
`,
};
