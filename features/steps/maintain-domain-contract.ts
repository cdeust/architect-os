import assert from 'node:assert/strict';
import { loadTiers, maintain, type MaintainRun } from '../../tools/watch/src/application/maintain.js';
import {
  evidenceOf,
  MaintainRefusal,
  queuedIntent,
  type Detector,
  type Finding,
  type FormView,
  type QueueDetector,
  type Result,
  type Tiers,
} from '../../tools/watch/src/domain/maintain.js';
import type { Files } from '../../tools/watch/src/domain/ports.js';
import { Then } from './helpers.js';

const sources = {
  id: 'sources',
  workflow: 'watch.yml',
  job: 'watch',
  failure: 'diagnose',
  diagnosis: 'Read the changed source.',
} satisfies Detector;

const audit = {
  id: 'audit',
  workflow: 'watch.yml',
  job: 'advisories',
  failure: 'queue',
  intent: {
    title: 'Review advisories',
    fields: { Author: 'Maintainer' },
    sections: { Constraints: 'Keep exact pins.', Problem: 'Review the affected packages.' },
    evidence: 'Problem',
  },
} satisfies QueueDetector;

const accepted = { value: 'ready', accepted: true };
const draft = { value: 'draft', accepted: false };
const form = {
  heading: 'Intent',
  fields: [
    { label: 'Status', required: true, values: [accepted, draft, { value: 'held', accepted: false }] },
    { label: 'Author', required: true },
    { label: 'Audience', required: false },
    { label: 'Urgency', required: false, values: [accepted] },
  ],
  sections: [
    { title: 'Problem', required: true },
    { title: 'Notes', required: false },
    { title: 'Constraints', required: true },
  ],
} satisfies FormView;
const facts = { day: '2026-12-11', run: '802', attempt: '3' };

function readOnly(path: string, value: string | undefined): Files {
  return {
    read: (requested) => {
      assert.equal(requested, path);
      return value;
    },
    exists: () => assert.fail('The reader must read directly.'),
    write: () => assert.fail('The reader must never write the source.'),
  };
}

Then('reading Maintain tiers with {} yields {string}', (condition: string, outcome: string) => {
  const secretShape = 'synthetic rejected text';
  const ordinary = { detectors: [sources, audit] } satisfies Tiers;
  const texts = {
    'a sensitive diagnosis': [{ ...sources, diagnosis: secretShape }, audit],
    'a sensitive title': [sources, { ...audit, intent: { ...audit.intent, title: secretShape } }],
    'a sensitive field': [
      sources,
      { ...audit, intent: { ...audit.intent, fields: { Author: secretShape } } },
    ],
    'a sensitive section': [
      sources,
      { ...audit, intent: { ...audit.intent, sections: { ...audit.intent.sections, Problem: secretShape } } },
    ],
  } satisfies Record<string, Detector[]>;
  const detectors = Object.entries(texts).find(([name]) => name === condition)?.[1] ?? ordinary.detectors;
  const document = { detectors };
  const repository = readOnly(
    'tools/watch/maintain.json',
    condition === 'no tiers file'
      ? undefined
      : condition === 'malformed JSON'
        ? '{'
        : JSON.stringify(document),
  );
  const inspected: string[] = [];
  const run = () =>
    loadTiers(
      repository,
      (raw) => {
        assert.deepEqual(raw, document);
        return condition === 'a refused schema' ? { ok: false } : { ok: true, value: document };
      },
      (value) => {
        inspected.push(value);
        return value === secretShape ? 'fixture shape' : undefined;
      },
    );
  if (outcome === 'loaded') {
    assert.equal(run(), document);
    assert.deepEqual(inspected, [
      sources.diagnosis,
      audit.intent.title,
      audit.intent.fields.Author,
      audit.intent.sections.Constraints,
      audit.intent.sections.Problem,
    ]);
  } else {
    assert.throws(run, { constructor: MaintainRefusal, message: outcome });
  }
});

Then(
  'Maintain with {} records the exact available outcomes and yields {string}',
  (condition: string, outcome: string) => {
    const results = new Map<string, Result>([
      ['sources', 'failure'],
      ['audit', 'failure'],
    ]);
    const findings = new Map<string, Finding>([['audit', 'confirmed']]);
    const detectors: Detector[] = [sources, audit];
    const reads: string[] = [];
    const activity: string[] = [];
    const runFacts =
      condition === 'an old run without an attempt' ? { day: facts.day, run: facts.run } : facts;
    const attempt = 'attempt' in runFacts ? ' attempt 3' : '';
    const sourcesRecord = `record sources failure diagnose 2026-12-11 run 802${attempt}`;
    const sourcesDiagnosis = 'diagnose sources owed to the operator, read-only: Read the changed source.';
    const auditEligible = `record audit failure queue-eligible 2026-12-11 run 802${attempt}`;
    let expected = [sourcesRecord, sourcesDiagnosis, auditEligible];
    let formText: string | undefined = JSON.stringify(form);
    let willRead = true;
    switch (condition) {
      case 'an old run without an attempt':
      case 'an unconfirmed failed audit':
        findings.set('audit', 'unavailable');
        expected = [
          sourcesRecord,
          sourcesDiagnosis,
          `record audit failure record 2026-12-11 run 802${attempt}`,
          'finding audit not confirmed; no intent',
        ];
        willRead = false;
        break;
      case 'only successful or skipped work':
        results.set('sources', 'success');
        results.set('audit', 'skipped');
        expected = [
          'record sources success record 2026-12-11 run 802 attempt 3',
          'record audit skipped record 2026-12-11 run 802 attempt 3',
        ];
        willRead = false;
        break;
      case 'a confirmed failed audit':
        expected.push('write audit.intent.md', "queue audit held for the operator's triage: audit.intent.md");
        break;
      case 'a missing form':
        formText = undefined;
        break;
      case 'a malformed form':
        formText = '{';
        break;
      case 'a refused form':
        break;
      case 'an unknown result':
        results.set('foreign', 'success');
        willRead = false;
        break;
      case 'a finding for an unknown detector':
        findings.set('foreign', 'confirmed');
        willRead = false;
        break;
      case 'a finding for a diagnosis':
        findings.set('sources', 'confirmed');
        willRead = false;
        break;
      case 'a missing result':
        results.delete('sources');
        expected = ['record sources not-reported record 2026-12-11 run 802 attempt 3', auditEligible];
        willRead = false;
        break;
      case 'an invalid second intent':
        detectors.push({
          ...audit,
          id: 'second',
          intent: { ...audit.intent, fields: { Unrecognized: 'value' } },
        });
        results.set('second', 'failure');
        findings.set('second', 'confirmed');
        expected.push('record second failure queue-eligible 2026-12-11 run 802 attempt 3');
        break;
      default:
        assert.fail(condition);
    }

    const apply = () =>
      maintain({
        tiers: { detectors },
        results,
        findings,
        facts: runFacts,
        repository: {
          ...readOnly('tools/plan/intent-form.json', formText),
          read: (requested) => {
            reads.push(requested);
            return readOnly('tools/plan/intent-form.json', formText).read(requested);
          },
        },
        parseForm: (raw) => {
          assert.deepEqual(raw, form);
          return condition === 'a refused form' ? { ok: false } : { ok: true, value: form };
        },
        queue: {
          ...readOnly('unused', undefined),
          write: (path, text) => {
            assert.match(text, /^# Intent: Review advisories\n/);
            activity.push(`write ${path}`);
          },
        },
        record: (line) => activity.push(line),
      });

    if (outcome.startsWith('MAINTAIN_'))
      assert.throws(apply, { constructor: MaintainRefusal, message: outcome });
    else apply();
    assert.deepEqual(activity, expected);
    assert.deepEqual(reads, willRead ? ['tools/plan/intent-form.json'] : []);
  },
);

Then('the held intent includes the prescribed fields and paragraphs in form order', () => {
  assert.equal(
    queuedIntent(form, audit.intent, evidenceOf(audit, facts)),
    [
      '# Intent: Review advisories',
      '',
      'Status: draft',
      'Author: Maintainer',
      '',
      '## Problem',
      '',
      'Review the affected packages.',
      '',
      'Detected by watch.yml, job advisories, run 802, attempt 3, on 2026-12-11.',
      '',
      '## Constraints',
      '',
      'Keep exact pins.',
      '',
    ].join('\n'),
  );
});

Then('a queued intent with {} is refused as {string}', (condition: string, reason: string) => {
  let chosenForm: FormView = form;
  let detector: QueueDetector = audit;
  switch (condition) {
    case 'an unknown field':
      detector = {
        ...audit,
        intent: { ...audit.intent, fields: { ...audit.intent.fields, Unrecognized: 'value' } },
      };
      break;
    case 'an unknown section':
      detector = {
        ...audit,
        intent: { ...audit.intent, sections: { ...audit.intent.sections, Unknown: 'value' } },
      };
      break;
    case 'an unknown evidence section':
      detector = { ...audit, intent: { ...audit.intent, evidence: 'Unknown' } };
      break;
    case 'a supplied closed field':
      detector = {
        ...audit,
        intent: { ...audit.intent, fields: { ...audit.intent.fields, Status: 'ready' } },
      };
      break;
    case 'a missing required field':
      detector = { ...audit, intent: { ...audit.intent, fields: {} } };
      break;
    case 'an inherited required field':
      chosenForm = { ...form, fields: [...form.fields, { label: 'constructor', required: true }] };
      break;
    case 'a required closed field with every value accepted':
      chosenForm = {
        ...form,
        fields: form.fields.map((field) =>
          field.label === 'Urgency' ? { ...field, required: true } : field,
        ),
      };
      break;
    case 'a missing required section':
      detector = {
        ...audit,
        intent: { ...audit.intent, sections: { Problem: audit.intent.sections.Problem } },
      };
      break;
    case 'a form without a hold':
      chosenForm = {
        ...form,
        fields: form.fields.map((field) => ('values' in field ? { ...field, values: [accepted] } : field)),
      };
      break;
    default:
      assert.fail(condition);
  }
  assert.throws(() => queuedIntent(chosenForm, detector.intent, evidenceOf(detector, facts)), {
    constructor: MaintainRefusal,
    message: reason,
  });
});

Then('a failed record-only detector produces no diagnosis or draft', () => {
  const activity: string[] = [];
  const readless: Files = {
    ...readOnly('unused', undefined),
    read: () => assert.fail('A record-only run does not read a form or draft.'),
  };
  const run: MaintainRun = {
    tiers: { detectors: [{ id: 'single', workflow: 'test.yml', job: 'only', failure: 'record' }] },
    results: new Map([['single', 'failure']]),
    findings: new Map(),
    repository: readless,
    queue: readless,
    parseForm: () => assert.fail('No form in a record-only run.'),
    record: (line) => activity.push(line),
    facts,
  };
  maintain(run);
  assert.deepEqual(activity, ['record single failure record 2026-12-11 run 802 attempt 3']);
});
