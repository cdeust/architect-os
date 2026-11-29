import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The decidable form of « a count or a state this README gives that the tree no longer gives » (journal, §129):
// docs/readme-facts.json, each phrase with its count and the query of the tree that gives it, from a closed list.

const WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];

/** A count as the README writes it: in words up to twenty, in digits above. */
export const inWords = (count: number): string => WORDS[count] ?? String(count);

const KINDS = ['page', 'pin', 'changelog', 'index'] as const;

const factSchema = () =>
  z
    .strictObject({
      phrase: z
        .string()
        .min(1)
        .max(300)
        .regex(/^[^\r\n]*$/),
      count: z.string().min(1),
      form: z.enum(['words', 'digits']),
      query: z.discriminatedUnion('name', [
        z.strictObject({ name: z.literal('profile-files') }),
        z.strictObject({ name: z.literal('watch-sources'), kind: z.enum(KINDS).optional() }),
      ]),
    })
    .superRefine((fact, context) => {
      const validForm =
        fact.form === 'words'
          ? WORDS.includes(fact.count)
          : /^\d+$/.test(fact.count) && Number(fact.count) > 20;
      if (!validForm) {
        context.addIssue({ code: 'custom', message: 'count not in its form', path: ['count'] });
        return;
      }
      if (!new RegExp(`\\b${fact.count}\\b`).test(fact.phrase)) {
        context.addIssue({ code: 'custom', message: 'count not in its phrase', path: ['count'] });
      }
    });

const factsSchema = () =>
  z.strictObject({
    description: z.string().min(1),
    facts: z
      .array(factSchema())
      .min(1)
      .refine((facts) => new Set(facts.map(({ phrase }) => phrase)).size === facts.length, {
        error: 'a phrase twice',
      }),
  });
type Facts = z.infer<ReturnType<typeof factsSchema>>;
type Query = Facts['facts'][number]['query'];

/** What the closed queries read of the tree. */
interface Tree {
  profiles: string[];
  sources: { kind: string }[];
}

const treeOf = (root: string): Tree => ({
  profiles: readdirSync(join(root, 'packages', 'sandbox', 'profiles')).filter((name) =>
    name.endsWith('.json'),
  ),
  sources: (
    JSON.parse(readFileSync(join(root, 'tools', 'watch', 'watch.json'), 'utf8')) as {
      sources: { kind: string }[];
    }
  ).sources,
});

const answer = (query: Query, tree: Tree): number =>
  query.name === 'profile-files'
    ? tree.profiles.length
    : tree.sources.filter(({ kind }) => query.kind === undefined || kind === query.kind).length;

/** What the gate refuses: a phrase the README no longer holds, a count the tree no longer gives. */
export function factDefects(facts: Facts, readme: string, tree: Tree): string[] {
  return facts.facts.flatMap(({ phrase, count, form, query }) => {
    if (!readme.includes(phrase)) return [`the README no longer holds ${JSON.stringify(phrase)}`];
    const given = answer(query, tree);
    const written = form === 'words' ? inWords(given) : String(given);
    const named =
      query.name === 'watch-sources' && query.kind !== undefined ? `${query.name} ${query.kind}` : query.name;
    return written === count
      ? []
      : [`${JSON.stringify(phrase)} says ${count}, the tree gives ${written} (${named})`];
  });
}

interface World {
  raw: { description: string; facts: Record<string, unknown>[] } & Record<string, unknown>;
  readme: string;
  tree: Tree;
}
const worldOf = (world: Parameters<typeof stored>[0]) => stored<World>(world, 'readmeFacts');

Given('the committed facts of the README', function () {
  this.state['readmeFacts'] = {
    raw: JSON.parse(readFileSync(join(ROOT, 'docs', 'readme-facts.json'), 'utf8')),
    readme: readFileSync(join(ROOT, 'docs', 'technical-reference.md'), 'utf8'),
    tree: treeOf(ROOT),
  } satisfies World;
});

const first = (w: World) => w.raw.facts[0]!;
const BREAKS: Record<string, (w: World) => void> = {
  'an unknown field in a fact': (w) => void (first(w)['note'] = 'x'),
  'an unknown field at the top': (w) => void (w.raw['note'] = 'x'),
  'a query that is not in the list': (w) => void (first(w)['query'] = { name: 'shell' }),
  'a kind of source that is not in the list': (w) =>
    void (first(w)['query'] = { name: 'watch-sources', kind: 'blog' }),
  'a kind on the profile query': (w) => void (first(w)['query'] = { name: 'profile-files', kind: 'index' }),
  'an empty phrase': (w) => void (first(w)['phrase'] = ''),
  'a phrase with a line break': (w) =>
    void (first(w)['phrase'] = 'What each of the five\nprofiles may write'),
  'a form that is not in the list': (w) => void (first(w)['form'] = 'roman'),
  'a count that is not in its phrase': (w) => void (first(w)['count'] = 'six'),
  'a count in words given as digits': (w) => {
    first(w)['phrase'] = 'each of the 5 profiles';
    first(w)['count'] = '5';
  },
  'a digits count of twenty or less': (w) => {
    first(w)['phrase'] = 'each of the 20 profiles';
    first(w)['count'] = '20';
    first(w)['form'] = 'digits';
  },
  'a count with regex metacharacters': (w) => {
    first(w)['count'] = '.*';
    first(w)['form'] = 'words';
  },
  'no fact': (w) => void (w.raw.facts = []),
  'a fact twice': (w) => void w.raw.facts.push({ ...first(w) }),
};

When('the copy of the facts is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `no defect named "${defect}"`);
  change(worldOf(this));
});

const CHANGES: Record<string, (w: World) => void> = {
  'the README is rewritten without the phrase of the indexes': (w) =>
    void (w.readme = w.readme.replace(
      'the two documentation indexes bound that risk',
      'the indexes bound that risk',
    )),
  'the tree holds a sixth profile file': (w) => void w.tree.profiles.push('gate.json'),
  'the register holds a thirty-second source': (w) => void w.tree.sources.push({ kind: 'page' }),
  'the register holds a third index': (w) => void w.tree.sources.push({ kind: 'index' }),
};

When('the facts of the README are read after this change: {}', function (change: string) {
  const apply = CHANGES[change];
  assert.ok(apply, `no change named "${change}"`);
  apply(worldOf(this));
});

Then('every fact of the README holds', function () {
  const w = worldOf(this);
  assert.deepEqual(factDefects(factsSchema().parse(w.raw), w.readme, w.tree), []);
});

Then('the copy of the facts is refused by its schema', function () {
  assert.equal(factsSchema().safeParse(worldOf(this).raw).success, false);
});

Then('the facts of the README are refused, because: {}', function (reason: string) {
  const w = worldOf(this);
  const defects = factDefects(factsSchema().parse(w.raw), w.readme, w.tree);
  assert.ok(defects.includes(reason), defects.join('\n'));
});

Then('the count {int} is written {string} in words', function (count: number, words: string) {
  assert.equal(inWords(count), words);
});
