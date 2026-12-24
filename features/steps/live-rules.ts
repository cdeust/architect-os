import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';

type Json = Record<string, any>;
const held = (name: string): Json =>
  JSON.parse(readFileSync(join(ROOT, `docs/design/ruleset-${name}.json`), 'utf8')) as Json;
/** What GitHub adds to a ruleset: its number, its dates and its links (read on 23 December 2026). */
const served = (id: number, ruleset: Json): Json => ({
  id,
  ...ruleset,
  source_type: 'Repository',
  created_at: '2026-11-17T15:00:15.148Z',
  current_user_can_bypass: 'never',
});
const reversed = (value: any): any =>
  Array.isArray(value)
    ? value.map(reversed).reverse()
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, reversed(one)]))
      : value;

/** The rulesets of each case, from the committed ones; the message of `gh` when GitHub gives none. */
const APPLIED: Record<string, (main: Json, tag: Json) => Json[] | string> = {
  'the committed rules': (main, tag) => [main, tag],
  'the committed rules, each list in another order': (main, tag) => [reversed(tag), reversed(main)],
  'the committed rules beside others': (main, tag) => [
    { ...tag, id: 103, name: 'main', rules: [] },
    { ...main, id: 104, name: 'another\u2028one\u0085here' },
    main,
    tag,
  ],
  'the committed rules, without who bypasses them': (main, tag) =>
    [main, tag].map(({ bypass_actors: _, ...rest }) => rest),
  'rules that do not require the verdict of the App': (main, tag) => {
    const { parameters } = main['rules'].find(({ type }: Json) => type === 'required_status_checks');
    parameters.required_status_checks.pop();
    return [main, tag];
  },
  'rules that an actor bypasses': (main, tag) => [
    { ...main, bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }] },
    tag,
  ],
  'rules that are only evaluated': (main, tag) => [{ ...main, enforcement: 'evaluate' }, tag],
  'no rule for the tag main': (main) => [main],
  'two rulesets named main': (main, tag) => [main, { ...main, id: 105 }, tag],
  'nothing, since it refuses to answer': () => 'gh: Resource not accessible by integration (HTTP 403)',
  'nothing, since it gives no answer': () => 'gh: HTTP 502',
};

/** `gh` as the script calls it: the list, cut to the three fields the script asks for, and one ruleset by its number. */
const GH = `#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const served = JSON.parse(readFileSync(process.env.SERVED, 'utf8'));
const [, , api, path, ...rest] = process.argv;
if (api !== 'api') process.exit(1);
if (typeof served === 'string') {
  console.error(served);
  process.exit(1);
}
const list = 'repos/o/r/rulesets?includes_parents=false&per_page=100';
if (path === list && rest.join(' ') === '--paginate --jq .[] | [.id, .name, .target]')
  for (const { id, name, target } of served) console.log(JSON.stringify([id, name, target]));
else {
  const found = served.find(({ id }) => path === 'repos/o/r/rulesets/' + id && rest.length === 0);
  if (found === undefined) process.exit(1);
  console.log(JSON.stringify(found));
}
`;

Given(/^GitHub applies (.+)$/, function (applied: string) {
  const change = APPLIED[applied];
  assert.ok(change !== undefined, `no case "${applied}"`);
  this.state['rulesets'] = change(served(101, held('main')), served(102, held('tag-main')));
});

When('the rules are compared', function () {
  const folder = mkdtempSync(join(tmpdir(), 'aos-live-rules-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, 'served.json'), JSON.stringify(this.state['rulesets']));
  writeFileSync(join(folder, 'gh'), GH);
  chmodSync(join(folder, 'gh'), 0o755);
  this.state['compared'] = spawnSync('python3', ['-I', join(ROOT, 'scripts/ci_rulesets.py')], {
    encoding: 'utf8',
    env: {
      PATH: `${folder}${delimiter}${process.env['PATH'] ?? ''}`,
      SERVED: join(folder, 'served.json'),
      GITHUB_REPOSITORY: 'o/r',
    },
  });
});

Then(/^the comparison (is started again|is not started again)$/, function (then: string) {
  const { stdout } = stored<ReturnType<typeof spawnSync>>(this, 'compared');
  const again = String(stdout).split('\n').includes('::notice title=No answer::GITHUB');
  assert.equal(again, then === 'is started again');
});
Then(/^the comparison ends in (success|failure) and says "(.+)"$/, function (end: string, words: string) {
  const { status, stdout, stderr } = stored<ReturnType<typeof spawnSync>>(this, 'compared');
  assert.equal(status, end === 'success' ? 0 : 1, String(stderr));
  assert.ok(`${String(stdout)}${String(stderr)}`.includes(words), `${String(stdout)}${String(stderr)}`);
});
