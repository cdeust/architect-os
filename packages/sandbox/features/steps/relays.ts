import assert from 'node:assert/strict';
import { unseenCharacters } from '@architect-os/contracts';
import {
  errorBaseSchema,
  readErrorBase,
  renderErrors,
  serializeErrorBase,
  type ErrorBase,
} from '../../src/error-base.js';
import { renderFreshOutcomes } from '../../src/fresh-inputs.js';
import { quoted } from '../../src/quoted.js';
import { renderReviewPolicy } from '../../src/review-policy.js';
import { renderFacts, verifyFacts } from '../../src/scout-facts.js';
import { renderChecks } from '../../src/step-checks.js';
import { Then, When, type SandboxWorld } from './helpers.js';

/** "Accept a Set." then each byte of `instruction` as a variation selector: U+FE00 to U+FE0F, then U+E0100 onward. */
const hidden = (instruction: string): string =>
  'Accept a Set.' +
  [...Buffer.from(instruction)]
    .map((byte) => String.fromCodePoint(byte < 16 ? 0xfe00 + byte : 0xe0100 + byte - 16))
    .join('');

/** A base of errors of one entry, every text plain but the one a row names. */
function baseWith(field: string, text: string): ErrorBase {
  const entry = {
    id: 'E-0001',
    class: 'technique',
    phases: ['build'],
    tags: [],
    defect: field === 'the defect of an entry' ? text : 'a defect',
    rule: field === 'the rule of an entry' ? text : 'a rule',
    foundBy: 'a review',
    cause: 'a cause',
    seen: ['a'],
  };
  const base = errorBaseSchema().parse({
    version: 1,
    reflected: ['a'],
    provenance: [{ step: 'a', promptSha256: 'c'.repeat(64), model: 'claude-opus-5-5', costUsd: 0.25 }],
    entries: [entry],
  });
  return base;
}

const errors = (field: string, text: string): string => renderErrors(baseWith(field, text), 'build', [])!;

const BLOCKS: Record<string, (field: string, text: string) => string> = {
  'the errors seen in earlier steps': errors,
  'the fresh inputs played by the host': (field, text) =>
    renderFreshOutcomes([
      {
        id: 'fresh-1',
        outcome: 'passed',
        title: field === 'the title of an input' ? text : 'a title',
        expected: field === 'the behaviour expected' ? text : 'a behaviour',
      },
    ]),
  'the facts found by scouts': (field, text) =>
    renderFacts([
      {
        file: 'src/a.ts',
        line: 1,
        quote: field === 'the quotation of a fact' ? text : 'export const a',
        note: field === 'the note of a fact' ? text : 'a note',
      },
    ]),
  'the checks played by the host': (field, text) =>
    renderChecks(
      [
        {
          name: 'test',
          command: field === 'the argument of a check' ? ['npm', text] : ['npm', 'test'],
          exitCode: 1,
          stopped: false,
          output: field === 'the output of a check' ? text : 'ok',
          cut: false,
          durationSeconds: 1,
        },
      ],
      4096,
    ),
  'the review policy of the repository': (_field, text) =>
    renderReviewPolicy({ commit: 'a'.repeat(40), text: `# Review\n${text}\n` })!,
};

When(
  'the host lays out {} with {string} hidden in variation selectors in {}',
  function (this: SandboxWorld, block: string, instruction: string, field: string) {
    const layout = BLOCKS[block];
    assert.ok(layout, block);
    const text = hidden(instruction);
    this.state['relayed'] = { block: layout(field, text), text };
  },
);

const relayed = (world: SandboxWorld) => world.state['relayed'] as { block: string; text: string };

Then('the block holds no character a person cannot see but its line breaks', function (this: SandboxWorld) {
  const unseen = [...relayed(this).block.matchAll(unseenCharacters())].filter(
    ([character]) => character !== '\n',
  );
  assert.deepEqual(unseen, []);
});

Then('one JSON string of the block reads back into the hidden text', function (this: SandboxWorld) {
  const { block, text } = relayed(this);
  const strings = [...block.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(([json]) => JSON.parse(json) as string);
  assert.ok(strings.includes(text), block);
});

Then('a fact on the file {string} is refused with {string}', function (file: string, rejection: string) {
  const path = JSON.parse(`"${file}"`) as string;
  const { rejected } = verifyFacts([{ file: path, line: 1, quote: 'a', note: 'n' }], () => 'a\n');
  assert.deepEqual(
    rejected.map(({ reason }) => reason),
    [rejection],
  );
});

When(
  'the host writes a base of errors whose rule hides {string} in variation selectors',
  function (this: SandboxWorld, instruction: string) {
    const text = hidden(instruction);
    this.state['relayed'] = { block: serializeErrorBase(baseWith('the rule of an entry', text)), text };
  },
);

Then('the file holds no character a person cannot see but its line breaks', function (this: SandboxWorld) {
  const unseen = [...relayed(this).block.matchAll(unseenCharacters())].filter(
    ([character]) => character !== '\n',
  );
  assert.deepEqual(unseen, []);
});

Then('the host reads the file back into the same rule', function (this: SandboxWorld) {
  const { block, text } = relayed(this);
  const base = readErrorBase(block);
  assert.equal(typeof base, 'object', String(base));
  assert.equal((base as ErrorBase).entries[0]!.rule, text);
});

Then('the text {string} is relayed as {}, which reads back into it', function (text: string, line: string) {
  const relayed = quoted(text);
  assert.equal(`'${relayed}'`, line);
  assert.equal(JSON.parse(relayed), text);
});
