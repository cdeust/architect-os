import assert from 'node:assert/strict';
import { findCredentialInBytes, findWrittenCredential } from '../../src/credential-shapes.js';
import { errorBaseSchema, renderErrors, serializeErrorBase, type ErrorBase } from '../../src/error-base.js';
import { quoted } from '../../src/quoted.js';
import { evidenceRefusal } from '../../src/specimen-tool.js';
import { InMemoryStepStore, StepStoreError } from '../../src/step-store.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

/** The character a row names, `U+0001` or `U+E0100`; a lone surrogate stays one code unit. */
const named = (codePoint: string): string => String.fromCodePoint(parseInt(codePoint.slice(2), 16));

/** A key of the Console cut by `cut` after two characters of its body, composed at run time. */
const keyCutBy = (cut: string): string => `${['sk', 'ant', 'ab'].join('-')}${cut}cdefgh`;

Then(
  'a key cut by the escape {string} is {string} in a text the host writes',
  function (escape: string, verdict: string) {
    assert.ok(verdict === 'found' || verdict === 'not found', verdict);
    const found = findWrittenCredential(`{"reason":"${keyCutBy(escape)}"}`);
    assert.equal(found, verdict === 'found' ? 'anthropic-key' : undefined);
  },
);

Then('a key cut by the escape {string} is found in the bytes of a file of UTF-16', function (escape: string) {
  assert.equal(findCredentialInBytes(Buffer.from(keyCutBy(escape), 'utf16le')), 'anthropic-key');
});

Then(
  'a key cut by the byte {word} and by the escape {string} is found in the bytes of a file',
  function (byte: string, escape: string) {
    const bytes = Buffer.concat([
      Buffer.from(`${['sk', 'ant', 'ab'].join('-')}`),
      Buffer.from([Number(byte)]),
      Buffer.from(`cd${escape}efgh`),
    ]);
    assert.equal(findCredentialInBytes(bytes), 'anthropic-key');
  },
);

Then(
  'a key cut by {word} and by the escape {string} is found in the bytes of a file of UTF-8',
  function (codePoint: string, escape: string) {
    const key = `${['sk', 'ant', 'ab'].join('-')}${named(codePoint)}cd${escape}efgh`;
    assert.equal(findCredentialInBytes(Buffer.from(key, 'utf8')), 'anthropic-key');
  },
);

Then(
  'with the one shape {string}, the text {string} holds it as written',
  function (pattern: string, text: string) {
    assert.equal(
      findWrittenCredential(text, [{ name: 'hexadecimal', pattern: new RegExp(pattern) }]),
      'hexadecimal',
    );
  },
);

/** A base of errors of one entry whose rule is `rule`, valid for its schema. */
export function baseWhoseRuleIs(rule: string): ErrorBase {
  return errorBaseSchema().parse({
    version: 1,
    reflected: ['a'],
    provenance: [{ step: 'a', promptSha256: 'c'.repeat(64), model: 'claude-opus-5-5', costUsd: 0.25 }],
    entries: [
      {
        id: 'E-0001',
        class: 'technique',
        phases: ['build'],
        tags: [],
        defect: 'a defect',
        rule,
        foundBy: 'a review',
        cause: 'a cause',
        seen: ['a'],
      },
    ],
  });
}

/** Records `text` as `kind` in a fresh in-memory store, and keeps what it threw. */
function keep(
  world: SandboxWorld,
  kind: 'review.verdict' | 'build.brief',
  name: string | undefined,
  text: string,
) {
  try {
    new InMemoryStepStore().reserve('demo').record(kind, name, text);
    world.state['store error'] = undefined;
  } catch (error) {
    world.state['store error'] = error;
  }
}

When(
  'the store keeps a review verdict, as the host writes it, whose finding holds a key cut by {word}',
  function (this: SandboxWorld, codePoint: string) {
    const verdict = {
      verdict: 'request_changes',
      findings: [
        { level: 'correctness', file: 'src/a.ts', line: 3, quote: 'x', reason: keyCutBy(named(codePoint)) },
      ],
      not_checked: [],
      criteria: [],
      claims: [],
    };
    // The form of `json` in src/step-tool.ts, the one writer of a kept verdict.
    keep(this, 'review.verdict', 'quality', `${quoted(verdict, 2)}\n`);
  },
);

When(
  'the store keeps the brief of a build whose block of errors holds a key cut by {word}',
  function (this: SandboxWorld, codePoint: string) {
    const block = renderErrors(baseWhoseRuleIs(keyCutBy(named(codePoint))), 'build', []);
    assert.ok(block !== undefined);
    keep(this, 'build.brief', undefined, `Build the thing.\n\n${block}`);
  },
);

Then('the store refuses the artifact with {string}', function (this: SandboxWorld, code: string) {
  const error = this.state['store error'];
  assert.ok(error instanceof StepStoreError, `expected a refusal, got ${String(error)}`);
  assert.equal(error.code, code);
});

When(
  'I judge an evidence text whose JSON writes a key of Anthropic cut by {word}',
  function (this: SandboxWorld, codePoint: string) {
    const key = `${['sk', 'ant', 'a'].join('-')}${named(codePoint)}pi03-${'K'.repeat(24)}`;
    this.state['refusal'] = evidenceRefusal(JSON.stringify({ observed: { findings: [key] } })) ?? 'none';
  },
);

Given(
  'the in-memory pass repository has a base of errors whose rule holds a key cut by {word}',
  function (this: SandboxWorld, codePoint: string) {
    const { repository } = stored<{ repository: { files: Map<string, string> } }>(this, 'passRules');
    repository.files.set(
      'reflection/errors.json',
      serializeErrorBase(baseWhoseRuleIs(keyCutBy(named(codePoint)))),
    );
  },
);
