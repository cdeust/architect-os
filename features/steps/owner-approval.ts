// The code owner of main and the notice of an approval (docs/design/journal/404.md). GitHub reads CODEOWNERS on the
// base branch and the last matching pattern wins, so one line for the whole tree is the only reading in which no path
// escapes. source: https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, Given, Then, stored } from './helpers.js';

const OWNERS_FILE = '.github/CODEOWNERS';
const NOTICE_FILE = '.github/workflows/owner-approval.yml';
const RESOLVER_FILE = '.github/workflows/pipeline-after-merge.yml';
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

function assertOwners(text: string): void {
  const rules = text
    .split('\n')
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter((line) => line !== '')
    .map((line) => line.split(/\s+/));
  assert.ok(rules.length > 0, 'CODEOWNERS names nobody');
  assert.equal(rules[0]![0], '*', 'CODEOWNERS does not cover the whole tree');
  assert.equal(
    rules.length,
    1,
    `a later line of CODEOWNERS takes ${rules.at(-1)![0]} from the owner of the tree`,
  );
  assert.deepEqual(rules[0]!.slice(1), ['@cdeust'], 'the whole tree is not owned by @cdeust alone');
}

/** The notice holds nothing: it is a file of the pull request, and its completion is all the resolver takes. */
function assertNotice(text: string): void {
  const doc = parse(text) as Record<string, unknown>;
  assert.deepEqual(
    doc['on'],
    { pull_request_review: { types: ['submitted'] } },
    'the notice has another trigger',
  );
  assert.deepEqual(doc['permissions'], {}, 'the notice holds a permission');
  assert.ok(
    !/\$\{\{|secrets|uses:/.test(text.replace(/^\s*#.*$/gm, '')),
    'the notice uses an action or a value of the event',
  );
  assert.deepEqual(
    doc['jobs'],
    {
      notice: {
        name: 'Owner approval',
        if: "github.event.review.state == 'approved' && github.event.review.user.login == github.repository_owner && github.event.pull_request.base.ref == 'main'",
        'runs-on': 'ubuntu-24.04',
        'timeout-minutes': 1,
        steps: [{ name: 'Wake the resolver of the default branch', run: 'true' }],
      },
    },
    'the notice is not the one job of an approval of the owner on main',
  );
  const resolver = parse(read(RESOLVER_FILE)) as { on: { workflow_run: { workflows: string[] } } };
  assert.ok(
    resolver.on.workflow_run.workflows.includes(String(doc['name'])),
    'the resolver does not wake on the name of the notice',
  );
}

const replaced = (text: string, from: string, to: string): string => {
  assert.equal(
    text.split(from).length,
    2,
    `"${from}" is not once in the file: the broken copy breaks nothing`,
  );
  return text.replace(from, to);
};

const RULE = '* @cdeust\n';
const OWNERS_BREAKS: Record<string, (text: string) => string> = {
  'without a line': (t) => replaced(t, RULE, ''),
  'with its line in a comment': (t) => replaced(t, RULE, '# ' + RULE),
  'that covers one directory': (t) => replaced(t, RULE, '/packages/ @cdeust\n'),
  'that names another owner': (t) => replaced(t, RULE, '* @other\n'),
  'that adds a second owner': (t) => replaced(t, RULE, '* @cdeust @other\n'),
  'that names nobody': (t) => replaced(t, RULE, '*\n'),
  'that frees the workflows on a later line': (t) => t + '/.github/workflows/\n',
  'that gives the scripts to another owner': (t) => t + '/scripts/ @other\n',
};

const NOTICE_BREAKS: Record<string, (text: string) => string> = {
  'under another name': (t) => replaced(t, 'name: Owner approval\n\n', 'name: Approval\n\n'),
  'for a dismissed review too': (t) => replaced(t, '[submitted]', '[submitted, dismissed]'),
  'that may write': (t) => replaced(t, 'permissions: {}', 'permissions:\n  contents: write'),
  'for a comment': (t) => replaced(t, "review.state == 'approved'", "review.state == 'commented'"),
  'for the approval of anyone': (t) =>
    replaced(t, '      && github.event.review.user.login == github.repository_owner\n', ''),
  'for every base branch': (t) => replaced(t, "      && github.event.pull_request.base.ref == 'main'\n", ''),
  'that checks the pull request out': (t) =>
    replaced(t, "        run: 'true'", "        run: 'true'\n      - uses: actions/checkout@v5"),
  'that prints the review': (t) => replaced(t, "run: 'true'", 'run: echo "${{ github.event.review.body }}"'),
};

const KINDS = {
  'the code owners file': { file: OWNERS_FILE, check: assertOwners, breaks: OWNERS_BREAKS },
  'the notice of an approval': { file: NOTICE_FILE, check: assertNotice, breaks: NOTICE_BREAKS },
} as const;
type Kind = keyof typeof KINDS;
const kindOf = (name: string): (typeof KINDS)[Kind] => {
  const kind = KINDS[name as Kind];
  assert.ok(kind, `no reader of ${name}`);
  return kind;
};

Given('the committed copy of {string}', function (this: ArchitectWorld, name: string) {
  this.state['approval kind'] = name;
  this.state['approval text'] = read(kindOf(name).file);
});
Given('a copy of {string} {string}', function (this: ArchitectWorld, name: string, defect: string) {
  const kind = kindOf(name);
  const broken = kind.breaks[defect];
  assert.ok(broken, `no broken copy "${defect}" of ${name}`);
  this.state['approval kind'] = name;
  this.state['approval text'] = broken(read(kind.file));
});
Then('its reader accepts it', function (this: ArchitectWorld) {
  kindOf(stored(this, 'approval kind')).check(stored(this, 'approval text'));
});
Then('its reader refuses it because {string}', function (this: ArchitectWorld, reason: string) {
  assert.throws(
    () => kindOf(stored(this, 'approval kind')).check(stored(this, 'approval text')),
    (error: Error) => error.message.includes(reason),
  );
});
Then('no other place where GitHub looks for code owners holds a file', () => {
  for (const other of ['CODEOWNERS', 'docs/CODEOWNERS']) assert.ok(!existsSync(join(ROOT, other)), other);
});
