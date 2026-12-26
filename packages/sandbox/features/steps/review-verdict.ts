import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  blocks,
  claimsRefusal,
  criteriaRefusal,
  recordedCriteriaRefusal,
  findingLevels,
  findingsReplays,
  replayRefusal,
  parseReviewVerdict,
  scenarioRejection,
  type FindingLevel,
  renderAcceptance,
  ReviewVerdictSchema,
  type ReviewVerdict,
} from '../../src/review-verdict.js';
import { noTree } from '../../src/cited-trees.js';
import { Given, PKG, Then, When, stored } from './helpers.js';

const valid = (): Record<string, any> => ({
  verdict: 'request_changes',
  findings: [{ level: 'correctness', file: 'src/a.ts', line: 12, quote: 'x = 1', reason: 'wrong' }],
  not_checked: ['the replay'],
  criteria: [
    {
      id: 'AC-001',
      status: 'met',
      evidence: [{ file: 'src/a.ts', line: 12, quote: 'x = 1' }],
      reason: 'x is set',
    },
  ],
  claims: [
    {
      id: 'CL-1',
      status: 'refuted',
      evidence: [{ file: 'src/a.ts', line: 12, quote: 'x = 1' }],
      reason: 'x is not what the claim says',
    },
  ],
});

const DEFECTS: Record<string, (v: Record<string, any>) => unknown> = {
  'an unknown level': (v) => (v['findings'][0]['level'] = 'nit'),
  'an unknown verdict': (v) => (v['verdict'] = 'maybe'),
  'a missing verdict': (v) => delete v['verdict'],
  'a missing findings': (v) => delete v['findings'],
  'a missing not_checked': (v) => delete v['not_checked'],
  'a missing level': (v) => delete v['findings'][0]['level'],
  'a missing file': (v) => delete v['findings'][0]['file'],
  'a missing line': (v) => delete v['findings'][0]['line'],
  'a missing quote': (v) => delete v['findings'][0]['quote'],
  'a missing reason': (v) => delete v['findings'][0]['reason'],
  'an extra key at the top': (v) => (v['comment'] = 'x'),
  'an extra key in a finding': (v) => (v['findings'][0]['severity'] = 1),
  'a non-integer line': (v) => (v['findings'][0]['line'] = 1.5),
  'a missing criteria': (v) => delete v['criteria'],
  'an unknown criterion status': (v) => (v['criteria'][0]['status'] = 'partial'),
  'a criterion id that is not an acceptance id': (v) => (v['criteria'][0]['id'] = 'REQ-001'),
  'a missing evidence': (v) => delete v['criteria'][0]['evidence'],
  'a missing criterion reason': (v) => delete v['criteria'][0]['reason'],
  'an extra key in a criterion': (v) => (v['criteria'][0]['note'] = 'x'),
  'an evidence on line 0': (v) => (v['criteria'][0]['evidence'][0]['line'] = 0),
  'an evidence quote on two lines': (v) => (v['criteria'][0]['evidence'][0]['quote'] = 'x\ny'),
  'an evidence quote with a carriage return': (v) => (v['criteria'][0]['evidence'][0]['quote'] = 'x\ry'),
  'an empty evidence quote': (v) => (v['criteria'][0]['evidence'][0]['quote'] = ''),
  'an evidence quote of 301 characters': (v) => (v['criteria'][0]['evidence'][0]['quote'] = 'q'.repeat(301)),
  'an empty evidence file': (v) => (v['criteria'][0]['evidence'][0]['file'] = ''),
  'an evidence file of 301 characters': (v) => (v['criteria'][0]['evidence'][0]['file'] = 'f'.repeat(301)),
  'a scenario without its step': (v) =>
    (v['findings'][0]['scenario'] = { file: 'features/a.feature', line: 3 }),
  'a scenario on line 0': (v) =>
    (v['findings'][0]['scenario'] = { file: 'features/a.feature', line: 0, step: 'Then x' }),
  'a scenario step on two lines': (v) =>
    (v['findings'][0]['scenario'] = { file: 'features/a.feature', line: 3, step: 'Then x\nAnd y' }),
  'an empty scenario file': (v) => (v['findings'][0]['scenario'] = { file: '', line: 3, step: 'Then x' }),
  'an extra key in a scenario': (v) =>
    (v['findings'][0]['scenario'] = { file: 'features/a.feature', line: 3, step: 'Then x', note: 'n' }),
  'a missing claims': (v) => delete v['claims'],
  'an unknown claim status': (v) => (v['claims'][0]['status'] = 'trusted'),
  'a claim id that is not a claim id': (v) => (v['claims'][0]['id'] = 'AC-1'),
  'a claim id with a suffix': (v) => (v['claims'][0]['id'] = 'CL-1x'),
  'a claim id with a prefix': (v) => (v['claims'][0]['id'] = 'xCL-1'),
  'a missing claim evidence': (v) => delete v['claims'][0]['evidence'],
  'a missing claim reason': (v) => delete v['claims'][0]['reason'],
  'an extra key in a claim': (v) => (v['claims'][0]['note'] = 'x'),
  'a claim evidence quote on two lines': (v) => (v['claims'][0]['evidence'][0]['quote'] = 'x\ny'),
  // The verdict's own words are quoted in the report of the step (journal, §287): a character a person cannot see is
  // refused by the class of the contract, the line feed apart.
  'a finding reason with a right-to-left override': (v) => (v['findings'][0]['reason'] = 'a\u202eb'),
  'a finding reason with a zero-width space': (v) => (v['findings'][0]['reason'] = 'a\u200bb'),
  'a criterion reason with a byte order mark': (v) => (v['criteria'][0]['reason'] = '\ufeffmet'),
  'a claim reason with a line separator': (v) => (v['claims'][0]['reason'] = 'a\u2028b'),
  'a thing not checked with a tag character': (v) => (v['not_checked'] = ['a\u{e0041}b']),
  'a criterion reason with a tab': (v) => (v['criteria'][0]['reason'] = 'a\tb'),
  'eleven proofs for a claim': (v) =>
    (v['claims'][0]['evidence'] = Array.from({ length: 11 }, () => v['claims'][0]['evidence'][0])),
  'eleven proofs for a criterion': (v) =>
    (v['criteria'][0]['evidence'] = Array.from({ length: 11 }, () => v['criteria'][0]['evidence'][0])),
};

Then('the committed review verdict schema is the JSON schema of the verdict contract', function () {
  const committed: unknown = JSON.parse(
    readFileSync(join(PKG, 'prompts', 'review-verdict.schema.json'), 'utf8'),
  );
  assert.deepEqual(
    committed,
    // draft-07: Claude Code 2.1.325 refuses the 2020-12 `$schema` zod writes by default (`--json-schema is not a valid
    // JSON Schema: no schema with key or ref …/draft/2020-12/schema`, measured), as the SDK does (journal §29).
    JSON.parse(JSON.stringify(z.toJSONSchema(ReviewVerdictSchema, { target: 'draft-07' }))),
  );
});

When('I parse a valid verdict', function () {
  this.state['verdict'] = parseReviewVerdict(valid());
});

Then('the parsed verdict is the valid verdict', function () {
  assert.deepEqual(stored<ReviewVerdict>(this, 'verdict'), valid());
});

When('I break a copy of the valid verdict with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = valid();
  breakIt(broken);
  this.state['broken'] = broken;
});

Then('parsing the broken verdict fails', function () {
  assert.throws(() => parseReviewVerdict(stored(this, 'broken')));
});

Given('a verdict {string} with finding levels {string}', function (verdict: string, levels: string) {
  this.state['verdict'] = parseReviewVerdict({
    verdict,
    findings:
      levels === ''
        ? []
        : levels.split(',').map((level) => ({ level, file: 'f', line: 1, quote: 'q', reason: 'r' })),
    not_checked: [],
    criteria: [],
    claims: [],
  });
});

Given('a verdict {string} with criteria statuses {string}', function (verdict: string, statuses: string) {
  this.state['verdict'] = parseReviewVerdict({
    verdict,
    findings: [],
    not_checked: [],
    criteria: statuses.split(',').map((status, index) => ({
      id: `AC-00${index + 1}`,
      status,
      evidence: [],
      reason: 'r',
    })),
    claims: [],
  });
});

Given('a verdict {string} with claim statuses {string}', function (verdict: string, statuses: string) {
  this.state['verdict'] = parseReviewVerdict({
    verdict,
    findings: [],
    not_checked: [],
    criteria: [],
    claims: statuses.split(',').map((status, index) => ({
      id: `CL-${index + 1}`,
      status,
      evidence: [],
      reason: 'r',
    })),
  });
});

Then('the verdict blocks is {word}', function (expected: string) {
  assert.equal(blocks(stored<ReviewVerdict>(this, 'verdict')), expected === 'true');
});

Then('a verdict of {int} quote characters on the boundary parses', function (length: number) {
  const verdict = valid();
  verdict['criteria'][0]['evidence'][0]['quote'] = 'q'.repeat(length);
  verdict['criteria'][0]['evidence'][0]['file'] = 'f'.repeat(length);
  verdict['criteria'][0]['evidence'] = Array.from(
    { length: 10 },
    () => verdict['criteria'][0]['evidence'][0],
  );
  assert.doesNotThrow(() => parseReviewVerdict(verdict));
});

Then(
  /^the criteria of the valid verdict against "([^"]*)" are refused with: (.*)$/,
  function (ids: string, reason: string) {
    const files = new Map([['src/a.ts', 'line\n'.repeat(11) + 'x = 1\n']]);
    const expected = ids === '' ? [] : ids.split(' ');
    assert.equal(
      criteriaRefusal(parseReviewVerdict(valid()), expected, {
        built: (path) => files.get(path),
        base: noTree,
        origin: noTree,
      }) ?? 'none',
      reason,
    );
  },
);

Then('the acceptance block for {string} is:', function (ids: string, text: string) {
  assert.equal(renderAcceptance(ids.split(' ')), `${text}\n`);
});

// O.3d: the scenario a correctness finding cites, and the refusals of the findings of a verdict.
const FEATURE = [
  'Feature: sums',
  '',
  '  Scenario: one and two',
  '    Then the sum is 3',
  '    And the log says Scenario: done',
  '    But not the carry of Rule: one',
  '    * it is logged',
  '',
  '  Scenario Outline: sums of <a>',
  '    Then the sum is <sum>',
  '',
  '    Examples:',
  '      | a | sum |',
  '      | 1 | 1   |',
  '',
  '  Scenario: with a table',
  '    Given the list:',
  '      | 3 |',
  '    Then the list is sorted',
  '',
  '  Rule: twice',
  '    Then the rule holds',
  '',
  '    Example: called twice',
  '      When it is called twice',
  '',
  '    Scenario Template: templated',
  '      Then the template holds',
  '',
].join('\r\n');

Given('the worktree feature {string} of the verdict tests', function (path: string) {
  this.state['files'] = new Map([
    [path, FEATURE],
    ['features/unlocated.feature', FEATURE],
    ['features/renamed.feature', FEATURE],
    ['src/a.ts', 'export const a = 1;\n'],
  ]);
});

Then(
  /^the cited scenario "([^"]*)" at line (\d+) with the step "([^"]*)" is refused with: (.*)$/,
  function (file: string, line: string, step: string, reason: string) {
    const files = stored<Map<string, string>>(this, 'files');
    assert.equal(
      scenarioRejection({ file, line: Number(line), step }, (path) => files.get(path)) ?? 'none',
      reason,
    );
  },
);

Then(
  /^the claims of the valid verdict against "([^"]*)" are refused with: (.*)$/,
  function (ids: string, reason: string) {
    const files = new Map([['src/a.ts', 'line\n'.repeat(11) + 'x = 1\n']]);
    const expected = ids === '' ? [] : ids.split(' ');
    assert.equal(
      claimsRefusal(parseReviewVerdict(valid()), expected, {
        built: (path) => files.get(path),
        base: noTree,
        origin: noTree,
      }) ?? 'none',
      reason,
    );
  },
);

/** Where a finding of the verdict tests points: `src/a.ts` holds `export const a = 1;` on line 1 alone. */
const CITATIONS: Record<string, { file: string; line: number; quote: string }> = {
  found: { file: 'src/a.ts', line: 1, quote: 'export' },
  lost: { file: 'ghost/never.ts', line: 999, quote: 'export' },
  end: { file: 'src/a.ts', line: 2, quote: '' },
  other: { file: 'src/a.ts', line: 1, quote: 'import' },
  zero: { file: 'src/a.ts', line: 0, quote: '' },
};

/**
 * A finding of the verdict tests: `<level>` alone, or `<level>+<cited>` citing line 3 of `features/<cited>.feature`,
 * `features/a.feature` for `scenario`; then `@<where>`, the line it cites (`CITATIONS`), found by default.
 */
function finding(spec: string): Record<string, unknown> {
  const [kind, at] = spec.split('@');
  const [level, cited] = kind!.split('+');
  const base = { level, ...CITATIONS[at ?? 'found'], reason: 'r' };
  if (cited === undefined) return base;
  const file = `features/${cited === 'scenario' ? 'a' : cited}.feature`;
  return { ...base, scenario: { file, line: 3, step: 'Then the sum is 3' } };
}

/** The locator of the verdict tests: a path as written, but `unlocated` nowhere and `renamed` under an unsafe name. */
const locate = (path: string): string | undefined =>
  path === 'features/unlocated.feature'
    ? undefined
    : path === 'features/renamed.feature'
      ? 'features/a:b.feature'
      : path;

Then(
  /^the findings "([^"]*)" with the levels "([^"]*)" and a cap of (\d+) give: (.*)$/,
  function (findings: string, levels: string, cap: string, result: string) {
    const files = stored<Map<string, string>>(this, 'files');
    const verdict = parseReviewVerdict({
      verdict: 'request_changes',
      findings: findings.split(',').map(finding),
      not_checked: [],
      criteria: [],
      claims: [],
    });
    const planned = findingsReplays(
      verdict,
      {
        levels: levels.split(',') as FindingLevel[],
        read: (path) => files.get(path),
        base: noTree,
        origin: noTree,
        locate,
      },
      Number(cap),
    );
    const said =
      'refused' in planned
        ? planned.refused
        : planned.replays.length === 0
          ? 'no replay'
          : `replay ${planned.replays.map(({ target, finding: n }) => `${target} for ${n}`).join(', ')}`;
    assert.equal(said, result);
  },
);

Then('the scenario file {string} is refused as unsafe before the worktree is read', function (file: string) {
  const verdict = parseReviewVerdict({
    verdict: 'request_changes',
    findings: [{ ...finding('correctness'), scenario: { file, line: 3, step: 'Then the sum is 3' } }],
    not_checked: [],
    criteria: [],
    claims: [],
  });
  const touched: string[] = [];
  const planned = findingsReplays(
    verdict,
    {
      levels: ['correctness'],
      read: (path) => (touched.push(path), 'Scenario: x\nThen the sum is 3\n'),
      base: (path) => (touched.push(path), undefined),
      origin: (path) => (touched.push(path), undefined),
      locate: (path) => (touched.push(path), path),
    },
    1,
  );
  assert.deepEqual(planned, { refused: 'constat 1 : REVIEW_SCENARIO_UNSAFE' });
  assert.deepEqual(touched, []);
});

const OUTCOMES: Record<string, { exitCode: number | null; stopped: boolean } | undefined> = {
  'the exit code 1': { exitCode: 1, stopped: false },
  'the exit code 2': { exitCode: 2, stopped: false },
  'the exit code 0': { exitCode: 0, stopped: false },
  'a stop at its limit': { exitCode: 0, stopped: true },
  'a signal': { exitCode: null, stopped: false },
  'no runner': undefined,
};

Then(
  /^the replay of finding (\d+) that ends with (.*) is refused with: (.*)$/,
  function (n: string, outcome: string, reason: string) {
    assert.ok(outcome in OUTCOMES, outcome);
    assert.equal(replayRefusal(Number(n), OUTCOMES[outcome]) ?? 'none', reason);
  },
);

Then(
  'a verdict whose claim {string} cites {string} is refused with: {string}',
  function (status: string, evidence: string, reason: string) {
    const files = new Map([['src/a.ts', 'line\n'.repeat(11) + 'x = 1\n']]);
    const verdict = valid();
    verdict['claims'][0]['status'] = status;
    verdict['claims'][0]['evidence'] = JSON.parse(evidence) as unknown;
    assert.equal(
      claimsRefusal(parseReviewVerdict(verdict), ['CL-1'], {
        built: (path) => files.get(path),
        base: noTree,
        origin: noTree,
      }) ?? 'none',
      reason,
    );
  },
);

/** The valid verdict, its criterion of the given status citing `evidence`, and the worktree it cites: line 12 of `src/a.ts`. */
function citingCriterion(status: string, evidence: string) {
  const files = new Map([['src/a.ts', 'line\n'.repeat(11) + 'x = 1\n']]);
  const verdict = valid();
  verdict['criteria'][0]['status'] = status;
  verdict['criteria'][0]['evidence'] = JSON.parse(evidence) as unknown;
  return { verdict: parseReviewVerdict(verdict), read: (path: string) => files.get(path) };
}

Then(
  'a verdict whose criterion {string} cites {string} is refused with: {string}',
  function (status: string, evidence: string, reason: string) {
    const { verdict, read } = citingCriterion(status, evidence);
    assert.equal(
      criteriaRefusal(verdict, ['AC-001'], { built: read, base: noTree, origin: noTree }) ?? 'none',
      reason,
    );
  },
);

Then(
  'a verdict whose criterion {string} cites {string} is refused under the rule of the recorded replays with: {string}',
  function (status: string, evidence: string, reason: string) {
    const { verdict, read } = citingCriterion(status, evidence);
    assert.equal(recordedCriteriaRefusal(verdict, ['AC-001'], read) ?? 'none', reason);
  },
);

/** The verdict the independent review of journal §287 gave the host: every citation on a file no worktree holds. */
function ghostVerdict(id: string, file: string, line: number) {
  const proof = { file, line, quote: 'x' };
  return parseReviewVerdict({
    verdict: 'request_changes',
    findings: [{ level: 'proposal', ...proof, reason: 'r' }],
    not_checked: [],
    criteria: [{ id, status: 'unmet', evidence: [proof], reason: 'r' }],
    claims: [],
  });
}

Then(
  'a verdict whose criterion {string} is unmet citing {string} at line {int}, with a proposal at that line, read where no file is, is refused with: {string}',
  function (id: string, file: string, line: number, reason: string) {
    this.state['ghost'] = ghostVerdict(id, file, line);
    assert.equal(
      criteriaRefusal(stored(this, 'ghost'), [id], { built: noTree, base: noTree, origin: noTree }) ?? 'none',
      reason,
    );
  },
);

Then('its findings alone are refused with: {string}', function (reason: string) {
  const planned = findingsReplays(
    stored(this, 'ghost'),
    { levels: findingLevels(), read: noTree, base: noTree, origin: noTree, locate: (path) => path },
    1,
  );
  assert.deepEqual(planned, { refused: reason });
});

Then(
  'a verdict whose second claim cites a line the host does not find is refused with: {string}',
  function (reason: string) {
    const files = new Map([['src/a.ts', 'line\n'.repeat(11) + 'x = 1\n']]);
    const verdict = valid();
    verdict['claims'][0]['status'] = 'verified';
    verdict['claims'].push({
      id: 'CL-2',
      status: 'refuted',
      evidence: [{ file: 'src/a.ts', line: 12, quote: 'y = 2' }],
      reason: 'r',
    });
    const trees = { built: (path: string) => files.get(path), base: noTree, origin: noTree };
    assert.equal(claimsRefusal(parseReviewVerdict(verdict), ['CL-1', 'CL-2'], trees) ?? 'none', reason);
  },
);

When('I parse a valid verdict whose finding reason is {string}', function (reason: string) {
  const verdict = valid();
  verdict['findings'][0]['reason'] = reason.replaceAll('\\n', '\n');
  this.state['parsed'] = ReviewVerdictSchema.parse(verdict);
});

Then('the parsed finding reason is {string}', function (reason: string) {
  assert.equal((this.state['parsed'] as ReviewVerdict).findings[0]!.reason, reason.replaceAll('\\n', '\n'));
});

When('I parse a valid verdict whose finding quote holds a zero-width space', function () {
  const verdict = valid();
  verdict['findings'][0]['quote'] = 'const a\u200b = 1;';
  this.state['parsed'] = ReviewVerdictSchema.parse(verdict);
});

Then('the parsed verdict keeps that quote as written', function () {
  assert.equal((this.state['parsed'] as ReviewVerdict).findings[0]!.quote, 'const a\u200b = 1;');
});
