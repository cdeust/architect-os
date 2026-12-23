import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { Given, ROOT, Then, stored } from './helpers.js';
import { firstDifference } from './ruleset-main.js';

/**
 * The one reader of docs/design/ruleset-tag-main.json: the body that recreates the ruleset that keeps a tag named
 * `main` out of the repository (`gh api -X PUT repos/<owner>/<repo>/rulesets/<id> --input
 * docs/design/ruleset-tag-main.json`). Both entries of the gate call `gate-run.yml@main`, and GitHub gives a tag
 * precedence over a branch of the same name in the reference of a called workflow ("Reuse workflows",
 * docs.github.com, read on 9 December 2026): a tag `main` would have the entries run the file of that tag
 * (docs/design/journal/218.md, line S; 259.md). The owner created the ruleset on 15 December 2026; its keys and values
 * are those of docs.github.com/en/rest/repos/rules ("Create a repository ruleset"), and the file was written from the
 * ruleset read through that API on 16 December 2026. The schema is strict, so a key it does not know is refused; the
 * rules below it name what a weakened copy lets through, then every value is held to the one decided.
 * It reads the committed file, never the setting GitHub applies: live.yml compares the two each day (journal, §434).
 */
const RuleSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('creation') }),
  z.strictObject({ type: z.literal('update') }),
  z.strictObject({ type: z.literal('deletion') }),
]);

const RulesetSchema = z.strictObject({
  name: z.string().min(1),
  target: z.enum(['branch', 'tag', 'push']),
  enforcement: z.enum(['active', 'disabled', 'evaluate']),
  conditions: z.strictObject({
    ref_name: z.strictObject({ include: z.array(z.string()), exclude: z.array(z.string()) }),
  }),
  bypass_actors: z.array(z.unknown()),
  rules: z.array(RuleSchema),
});

export type TagMainRuleset = z.infer<typeof RulesetSchema>;

const TAG = 'refs/tags/main';
/** Creating the tag is what would change the file the entries call; moving or deleting one is closed as well. */
const RULES = ['creation', 'update', 'deletion'] as const;

/** The ruleset as the owner created it on 15 December 2026, value by value, read through the API the next day. */
const DECIDED: TagMainRuleset = {
  name: 'tag-main',
  target: 'tag',
  enforcement: 'active',
  conditions: { ref_name: { include: [TAG], exclude: [] } },
  bypass_actors: [],
  rules: [{ type: 'creation' }, { type: 'update' }, { type: 'deletion' }],
};

/**
 * The ruleset the text describes, or an error whose words name what it lets through. The text must be the canonical
 * form of what it parses to (two spaces, a final newline), so a key written twice is refused; then the shape, strict;
 * then what a weakened copy lets through, by name; then every value against the decided one.
 */
export function tagMainRuleset(text: string): TagMainRuleset {
  const value = JSON.parse(text) as unknown;
  assert.equal(
    text,
    `${JSON.stringify(value, null, 2)}\n`,
    'the text is not the canonical form of what it parses to: a key written twice, or another layout',
  );
  const parsed = RulesetSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  const ruleset = parsed.data;
  assert.equal(ruleset.target, 'tag', `the ruleset applies to a ${ruleset.target}, not to tags`);
  assert.equal(ruleset.enforcement, 'active', `the ruleset is not enforced: ${ruleset.enforcement}`);
  assert.equal(ruleset.bypass_actors.length, 0, 'an actor may bypass the ruleset');
  const { include, exclude } = ruleset.conditions.ref_name;
  assert.ok(include.includes(TAG), `${TAG} is not among the included refs`);
  assert.equal(include.length, 1, `a ref other than ${TAG} is included`);
  assert.equal(exclude.length, 0, 'a ref is excluded from the ruleset');
  for (const type of RULES) {
    const count = ruleset.rules.filter((rule) => rule.type === type).length;
    assert.notEqual(count, 0, `no rule ${type}`);
    assert.equal(count, 1, `the rule ${type} is written ${count} times`);
  }
  const at = firstDifference(ruleset, DECIDED, '');
  assert.equal(
    at,
    undefined,
    `${at} is not the value decided on 15 December 2026: another policy changes the reader too`,
  );
  return ruleset;
}

const FILE = 'docs/design/ruleset-tag-main.json';

Given('the committed description of the ruleset of the tag main', function () {
  this.state['tag-ruleset-text'] = readFileSync(join(ROOT, FILE), 'utf8');
});

Then('it describes a ruleset that no actor bypasses and that forbids creating the tag main', function () {
  tagMainRuleset(stored<string>(this, 'tag-ruleset-text'));
});

type Json = Record<string, any>;
const withoutRule = (type: string) => (r: Json) => {
  r['rules'] = r['rules'].filter((rule: Json) => rule['type'] !== type);
};
const RULESET_BREAKS: Record<string, (ruleset: Json) => void> = {
  'that the administrator role always bypasses': (r) => {
    r['bypass_actors'] = [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }];
  },
  'that is disabled': (r) => {
    r['enforcement'] = 'disabled';
  },
  'that only evaluates': (r) => {
    r['enforcement'] = 'evaluate';
  },
  'that applies to branches': (r) => {
    r['target'] = 'branch';
  },
  'that includes the branch main instead': (r) => {
    r['conditions']['ref_name']['include'] = ['refs/heads/main'];
  },
  'that includes every tag': (r) => {
    r['conditions']['ref_name']['include'] = [TAG, '~ALL'];
  },
  'that excludes the tag main': (r) => {
    r['conditions']['ref_name']['exclude'] = [TAG];
  },
  'without the rule of creation': withoutRule('creation'),
  'without the rule of update': withoutRule('update'),
  'without the rule of deletion': withoutRule('deletion'),
  'with the rule of creation twice': (r) => {
    r['rules'].push({ type: 'creation' });
  },
  'with an unknown key': (r) => {
    r['current_user_can_bypass'] = 'always';
  },
  'with a parameter on the rule of update': (r) => {
    r['rules'].find((rule: Json) => rule['type'] === 'update')['parameters'] = {
      update_allows_fetch_and_merge: true,
    };
  },
  'with a rule of another type': (r) => {
    r['rules'].push({ type: 'non_fast_forward' });
  },
  'without its bypass list': (r) => {
    delete r['bypass_actors'];
  },
  'under another name': (r) => {
    r['name'] = 'main';
  },
  'with its rules in another order': (r) => {
    r['rules'].reverse();
  },
};
/** Copies that are broken in their text, which no parsed value can carry. */
const TEXT_BREAKS: Record<string, (text: string) => string> = {
  'that says disabled, then active': (text) =>
    text.replace(
      '  "enforcement": "active",\n',
      '  "enforcement": "disabled",\n  "enforcement": "active",\n',
    ),
  'on one line': (text) => `${JSON.stringify(JSON.parse(text))}\n`,
};

Then(
  'a description of the ruleset of the tag main {} is refused with {string}',
  function (kind: string, words: string) {
    const original = stored<string>(this, 'tag-ruleset-text');
    const breakText = TEXT_BREAKS[kind];
    const breakIt = RULESET_BREAKS[kind];
    assert.ok(breakText !== undefined || breakIt !== undefined, `no broken ruleset named "${kind}"`);
    let broken: string;
    if (breakText !== undefined) broken = breakText(original);
    else {
      const value = JSON.parse(original) as Json;
      breakIt!(value);
      broken = `${JSON.stringify(value, null, 2)}\n`;
    }
    assert.notEqual(broken, original, 'the copy is not broken');
    assert.throws(
      () => tagMainRuleset(broken),
      (error: Error) => {
        assert.ok(error.message.includes(words), `refused with other words: ${error.message}`);
        return true;
      },
    );
  },
);
