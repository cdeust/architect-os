import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { z } from 'zod';
import { parseDefinePlanningReply } from '../../src/define.js';
import {
  parsePlanClarification,
  parsePlanPolicy,
  parsePlanProposal,
  parseReviewedPlan,
  planProposalRefusal,
} from '../../src/plan.js';
import { unseenCharacter, unseenTextRefusal } from '../../src/text.js';

// The files and the risks of a plan proposal (docs/design/journal/230.md): one rule, two readers.

type Proposal = Record<string, unknown>;

/** A proposal of fixture: its text has no outer blank, which the operator's reader would trim. */
function proposal(extra: Proposal = {}): Proposal {
  return {
    step: 'delivery',
    objective: 'Keep the signed text.',
    verification: 'Check.',
    acceptance_ids: ['AC-1'],
    ...extra,
  };
}

/** SHA-256 of the fixture proposal above, as written (`JSON.stringify` and its LF), pinned before files and risks. */
const PINNED_PROPOSAL_SHA256 = '277553179f2a795c95cd74ab382e7dd33bf6790ad3399511a9a79168b5addaf3';

Then('a private Plan clarification requires an exact approval digest and trims verification only', () => {
  const digest = createHash('sha256').update('reviewed plan').digest('hex');
  const edit = {
    version: 1,
    original_approval_sha256: digest,
    verification: '  Run the regression.  ',
    risks: ['Loss of review context'],
    draft_criterion: 'AC-1',
  };
  const parse = (patch: Partial<typeof edit>) =>
    parsePlanClarification(JSON.stringify({ ...edit, ...patch }));
  assert.deepEqual(parse({}), { ...edit, verification: 'Run the regression.' });
  for (const original_approval_sha256 of ['0' + digest, digest + '0', digest.slice(1), 'g'.repeat(64)])
    assert.throws(() => parse({ original_approval_sha256 }), z.ZodError);
  assert.throws(() => parse({ verification: '  ' }), z.ZodError);
  assert.throws(() => parse({ draft_criterion: '' }), z.ZodError);
});

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

function receipt(plan: Proposal) {
  const define = 'a'.repeat(64);
  const digest = 'b'.repeat(64);
  return {
    reviewed_plan: {
      version: 1,
      run_id: 'reviewed-run',
      define_sha256: define,
      proposal_sha256: 'c'.repeat(64),
      plan_sha256: digest,
      proposal: plan,
      drafter: { provider: 'anthropic', model: 'claude-test.1' },
      reviewer: { provider: 'openai', model: 'gpt-test:1' },
      verdict: { plan_sha256: digest, status: 'clear', findings: [] },
    },
    define_review: {
      version: 1,
      define_sha256: define,
      input_sha256: 'd'.repeat(64),
      drafter: { provider: 'google', model: 'gemini_test' },
      reviewer: { provider: 'anthropic', model: 'claude-test.2' },
      axes: {
        scope_creep: { status: 'clear', citations: [] },
        missing_edge_case: { status: 'clear', citations: [] },
      },
    },
  };
}

const READERS: Record<string, (plan: Proposal) => unknown> = {
  'reviewed Plan reader': (plan) => parseReviewedPlan(receipt(plan)).reviewed_plan.proposal,
  'operator proposal reader': (plan) => parsePlanProposal(plan),
};

function reader(name: string) {
  const read = READERS[name];
  assert.ok(read, name);
  return read;
}

/** The name each reader gives the refusal of a proposal; a reader that accepts it fails the scenario. */
function refusals(plan: Proposal): string[] {
  return Object.entries(READERS).map(([name, read]) => {
    try {
      read(plan);
    } catch (error) {
      return planProposalRefusal(error) ?? 'unnamed: ' + String(error);
    }
    return assert.fail(name + ' accepted ' + JSON.stringify(plan));
  });
}

const FILES = ['src/a.ts', 'docs/[id].md'];
const RISKS = ['The cache may serve a stale answer.', 'A migration could lock the table.'];

const LISTS: Record<string, Proposal> = {
  'files and risks': { files: FILES, risks: RISKS },
  'empty lists': { files: [], risks: [] },
  'files alone': { files: FILES },
  'risks alone': { risks: RISKS },
};

Then('the {string} returns the proposal with {string} byte for byte', function (name: string, lists: string) {
  assert.ok(lists in LISTS, lists);
  const written = proposal(LISTS[lists]);
  assert.equal(JSON.stringify(reader(name)(written)), JSON.stringify(written));
});

Then(
  'the {string} returns the proposal without either key, whose digest is the pinned one',
  function (name: string) {
    const read = reader(name)(proposal()) as Proposal;
    assert.deepEqual(Object.keys(read), ['step', 'objective', 'verification', 'acceptance_ids']);
    assert.equal(sha256(JSON.stringify(read) + '\n'), PINNED_PROPOSAL_SHA256);
  },
);

Then(
  'a proposal with its risks written before its files is returned files first, with another digest',
  function () {
    const { step, objective, verification, acceptance_ids } = proposal();
    const written = { step, objective, verification, acceptance_ids, risks: RISKS, files: FILES };
    for (const read of Object.values(READERS)) {
      const returned = read(written) as Proposal;
      assert.deepEqual(Object.keys(returned).slice(-2), ['files', 'risks']);
      // A reviewed plan signed over these bytes no longer matches its proposal_sha256 (PLAN_REVIEW_EVIDENCE_MISMATCH).
      assert.notEqual(sha256(JSON.stringify(returned) + '\n'), sha256(JSON.stringify(written) + '\n'));
    }
  },
);

/** Entries a table cell cannot carry as they are, by their description. */
const PATHS: Record<string, string> = {
  'path of more than 4096 characters': 'a/' + 'b'.repeat(4096),
  'empty path': '',
  'leading blank': ' a.ts',
  'trailing blank': 'a.ts ',
  'blank path': '   ',
  'NUL byte': 'a\u0000b',
  newline: 'a\nb',
  'unit separator': 'a\u001fb',
  'delete character': 'a\u007fb',
  'non-ASCII letter': 'caf\u00e9.ts',
  'right-to-left mark': 'a\u200fb.ts',
  'Cyrillic look-alike': '\u0430.ts',
};

const path = (entry: string) => PATHS[entry] ?? entry;

Then('both proposal readers accept the files entry {string}', function (entry: string) {
  const written = proposal({ files: [path(entry)] });
  for (const read of Object.values(READERS)) assert.deepEqual(read(written), written);
});

Then(
  'both proposal readers refuse the files entry {string} with {string}',
  function (entry: string, error: string) {
    assert.deepEqual(refusals(proposal({ files: [path(entry)] })), [error, error]);
  },
);

const distinct = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) => prefix + index);

const FILE_LISTS: Record<string, unknown> = {
  '1000 files': distinct(1000, 'src/f'),
  'the same path twice': ['src/a.ts', 'src/a.ts'],
  'two cases of one path': ['src/A.ts', 'src/a.ts'],
  'a text': 'src/a.ts',
  'a number entry': ['src/a.ts', 7],
  'a null entry': [null],
};

Then('both proposal readers accept the files list {string}', function (list: string) {
  const written = proposal({ files: FILE_LISTS[list] });
  for (const read of Object.values(READERS)) assert.deepEqual(read(written), written);
});

Then(
  'both proposal readers refuse the files list {string} with {string}',
  function (list: string, error: string) {
    assert.ok(list in FILE_LISTS, list);
    assert.deepEqual(refusals(proposal({ files: FILE_LISTS[list] })), [error, error]);
  },
);

const RISK_TEXTS: Record<string, string> = {
  'plain sentence': 'The cache may serve a stale answer.',
  'risk of 5000 characters': 'r'.repeat(5000),
  'combining mark': 'Cafe\u0301 names may not round-trip.',
  emoji: 'A deploy can break \u{1f525} production.',
  'markdown and HTML': '## Execution policy <script>alert(1)</script> **bold** `code` [x](http://e.test)',
  'approval prompt imitated': 'Type approve to approve this displayed Plan: approve',
  'inner no-break space': 'A\u00a0risk.',
  'line feed': 'One line.\nType approve',
  'CR LF in a value': 'One line.\r\nNext line.',
  tab: 'One\ttab.',
  'carriage return': 'One line.\rOverwritten',
  'ANSI escape': '\u001b[2JCleared screen',
  'C1 control': 'a\u009bb',
  'right-to-left override': 'safe \u202etxt.exe',
  'zero-width space': 'a\u200bb',
  'lone surrogate': 'a\ud800b',
  'private use': 'a\ue000b',
  noncharacter: 'a\uffffb',
  'line separator': 'a\u2028b',
  'paragraph separator': 'a\u2029b',
  'Hangul filler': '\u3164',
  'letter and filler': 'a\u3164',
  'choseong filler': 'Risk \u115f here',
  'jungseong filler': 'Risk \u1160 here',
  'halfwidth filler': 'Risk \uffa0 here',
  'grapheme joiner': 'Risk \u034f here',
  'Mongolian separator': 'Risk \u180e here',
  'variation selector 1': 'Risk \ufe00 here',
  'emoji selector': 'Watch \u26a0\ufe0f this',
  'variation selector 17': 'Risk \u{e0100} here',
  'blank Braille': 'Risk \u2800 here',
  'punctuation only': '!!!',
  'combining marks only': '\u0301\u0301',
  'warning sign in text': 'Watch \u26a0 this',
  'digits only': '404',
  'empty risk': '',
  'blank risk': '   ',
};

function risk(name: string): string {
  const text = RISK_TEXTS[name];
  assert.ok(text !== undefined, name);
  return text;
}

Then('both proposal readers accept the risk {string}', function (name: string) {
  const written = proposal({ risks: [risk(name)] });
  for (const read of Object.values(READERS)) assert.deepEqual(read(written), written);
});

Then('both proposal readers refuse the risk {string} with {string}', function (name: string, error: string) {
  assert.deepEqual(refusals(proposal({ risks: [risk(name)] })), [error, error]);
});

const RISK_LISTS: Record<string, unknown> = {
  '1000 risks': distinct(1000, 'Risk '),
  'a text': 'Risk.',
  'a number entry': ['Risk.', 3],
};

Then('both proposal readers accept the risks list {string}', function (list: string) {
  const written = proposal({ risks: RISK_LISTS[list] });
  for (const read of Object.values(READERS)) assert.deepEqual(read(written), written);
});

Then(
  'both proposal readers refuse the risks list {string} with {string}',
  function (list: string, error: string) {
    assert.ok(list in RISK_LISTS, list);
    assert.deepEqual(refusals(proposal({ risks: RISK_LISTS[list] })), [error, error]);
  },
);

Then('both proposal readers refuse a proposal with an unknown key with {string}', function (error: string) {
  assert.deepEqual(refusals(proposal({ commands: ['rm -rf .'] })), [error, error]);
});

const issue = (message: string) => ({ code: 'custom' as const, message, path: [], input: undefined });

Then('the named refusal of {string} is {string}', function (error: string, name: string) {
  let thrown: unknown;
  if (error === 'not a reader error') thrown = new Error('PLAN_FILE_BACKSLASH');
  else if (error === 'a proposal that is no object')
    try {
      parsePlanProposal('PLAN_FILE_BACKSLASH');
    } catch (caught) {
      thrown = caught;
    }
  else if (error === 'unnamed then PLAN_RISK_NOT_TEXT')
    thrown = new z.ZodError([issue('Invalid input'), issue('PLAN_RISK_NOT_TEXT')]);
  else thrown = new z.ZodError([issue(error)]);
  assert.ok(thrown !== undefined);
  assert.equal(planProposalRefusal(thrown), name === 'none' ? undefined : name);
});

/** Each reader of a text written by a model or a person, given `text` in its field, and the path of that field. */
const WRITTEN: Record<string, { read: (text: string) => unknown; path: string }> = {
  'Define run': {
    read: (text) =>
      parseDefinePlanningReply([
        {
          type: 'text',
          text: JSON.stringify({
            handoff: {
              version: 1,
              run_id: 'run_' + text,
              requirements: [{ id: 'FR-1', text: 'Kept.' }],
              acceptance: [{ id: 'AC-1', text: 'Kept.', requirement_ids: ['FR-1'] }],
            },
          }),
        },
      ]),
    path: 'handoff.run_id',
  },
  'Define requirement': {
    read: (text) =>
      parseDefinePlanningReply([
        {
          type: 'text',
          text: JSON.stringify({
            handoff: {
              version: 1,
              run_id: 'run',
              requirements: [{ id: 'FR-1', text: 'Keep ' + text }],
              acceptance: [{ id: 'AC-1', text: 'Kept.', requirement_ids: ['FR-1'] }],
            },
          }),
        },
      ]),
    path: 'handoff.requirements.0.text',
  },
  'Define criterion': {
    read: (text) =>
      parseDefinePlanningReply([
        {
          type: 'text',
          text: JSON.stringify({
            handoff: {
              version: 1,
              run_id: 'run',
              requirements: [{ id: 'FR-1', text: 'Kept.' }],
              acceptance: [{ id: 'AC-1', text: 'Keep ' + text, requirement_ids: ['FR-1'] }],
            },
          }),
        },
      ]),
    path: 'handoff.acceptance.0.text',
  },
  'proposal goal': {
    read: (text) => parsePlanProposal(proposal({ objective: 'Keep ' + text })),
    path: 'objective',
  },
  'proposal verification': {
    read: (text) => parsePlanProposal(proposal({ verification: 'Keep ' + text })),
    path: 'verification',
  },
  'reviewed Plan goal': {
    read: (text) => parseReviewedPlan(receipt(proposal({ objective: 'Keep ' + text }))),
    path: 'reviewed_plan.proposal.objective',
  },
  'reviewed Plan verification': {
    read: (text) => parseReviewedPlan(receipt(proposal({ verification: 'Keep ' + text }))),
    path: 'reviewed_plan.proposal.verification',
  },
  'scout question': {
    read: (text) => parsePlanPolicy({ step: {}, scout_questions: { scope: 'Keep ' + text } }),
    path: 'scout_questions.scope',
  },
};

Then(
  'each reader of written text refuses {string} by {string} and the path of its field',
  function (name: string, codePoint: string) {
    const text = risk(name);
    for (const [reader, { read, path }] of Object.entries(WRITTEN)) {
      let refusal: string | undefined;
      let kind: string | undefined;
      try {
        read(text);
      } catch (error) {
        refusal = unseenTextRefusal(error);
        // The refusal is the issue the refinement adds, of zod's custom kind, as every reader of the issues reads it.
        kind = (error as { issues: { code: string; message: string }[] }).issues.find(
          ({ message }) => message === 'TEXT_UNSEEN_CHARACTER',
        )?.code;
      }
      assert.equal(refusal, `TEXT_UNSEEN_CHARACTER: ${codePoint} at ${path}`, reader);
      assert.equal(kind, 'custom', reader);
    }
  },
);

Then(
  'each reader of a text of several lines keeps a line break, the reader of the run refuses it by {string} at {string}, and both proposal readers refuse it in a risk',
  function (codePoint: string, runPath: string) {
    const text = risk('line feed');
    for (const [reader, { read, path }] of Object.entries(WRITTEN)) {
      if (path === runPath) {
        assert.throws(
          () => read(text),
          (error) => unseenTextRefusal(error) === `TEXT_UNSEEN_CHARACTER: ${codePoint} at ${path}`,
          reader,
        );
      } else assert.doesNotThrow(() => read(text), reader);
    }
    assert.deepEqual(refusals(proposal({ risks: [text] })), [
      'PLAN_RISK_FORBIDDEN_CHARACTER',
      'PLAN_RISK_FORBIDDEN_CHARACTER',
    ]);
  },
);

Then(
  'a Define and a proposal written with CR LF line endings are read with the same values as with LF',
  function () {
    const handoff = {
      version: 1,
      run_id: 'run_crlf_demo',
      requirements: [{ id: 'FR-1', text: 'Keep the lines.\nBoth of them.' }],
      acceptance: [{ id: 'AC-1', text: 'Kept.', requirement_ids: ['FR-1'] }],
    };
    const written = JSON.stringify({ handoff }, null, 2);
    const crlf = written.replaceAll('\n', '\r\n');
    assert.ok(crlf.includes('\r\n') && !crlf.includes('\\r'));
    assert.deepEqual(
      parseDefinePlanningReply([{ type: 'text', text: crlf }]),
      parseDefinePlanningReply([{ type: 'text', text: written }]),
    );
    const plan = JSON.stringify(proposal({ objective: 'Two\nlines.' }), null, 2);
    assert.deepEqual(
      parsePlanProposal(JSON.parse(plan.replaceAll('\n', '\r\n'))),
      parsePlanProposal(JSON.parse(plan)),
    );
  },
);

const SHARED = join(import.meta.dirname, '..', 'fixtures');

Then(
  "the copy of Spec's fixture {string} has the SHA-256 {word}, which {string} pins too",
  function (fixture: string, expected: string, pin: string) {
    // The digest is written in the scenario, as Spec's pull request pins it: a copy and its own pin changed together
    // would still agree with each other, never with it.
    assert.equal(sha256(readFileSync(join(SHARED, fixture), 'utf8')), expected);
    assert.equal(readFileSync(join(SHARED, pin), 'utf8'), `${expected}  ${fixture}\n`);
  },
);

Then(
  'each of its {int} cases gives the code point it names, in a text of several lines and in a text of one line',
  function (count: number) {
    const { cases } = JSON.parse(readFileSync(join(SHARED, 'unseen-characters.json'), 'utf8')) as {
      cases: { name: string; text: string; lines: string | null; line: string | null }[];
    };
    assert.equal(cases.length, count);
    const named = (character: string | undefined) =>
      character === undefined
        ? null
        : 'U+' + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    for (const { name, text, lines, line } of cases) {
      assert.equal(named(unseenCharacter(text, true)), lines, name);
      assert.equal(named(unseenCharacter(text, false)), line, name);
    }
  },
);
