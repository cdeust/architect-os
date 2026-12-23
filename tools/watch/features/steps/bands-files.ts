import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { findCredential } from '@architect-os/sandbox';
import { intentFormPath } from '../../src/application/maintain.js';
import { ANSWERS, BandsRefusal, SIGMA_TIERS } from '../../src/domain/bands.js';
import { checkSpecimens } from '../../src/domain/triage.js';
import { BANDS, LEDGER, METRIC, SPECIMENS } from '../../src/infrastructure/bands-command.js';
import {
  parseAlert,
  parseBands,
  parseDiagnosis,
  parseFinding,
  parseLedger,
  parseMetric,
  parseSpecimens,
} from '../../src/infrastructure/bands-schema.js';
import { FsFiles } from '../../src/infrastructure/fs-files.js';
import { REPOSITORY, Then } from './support.js';

/** A committed file of this repository. */
export const committed = (path: string): string => {
  const text = new FsFiles(REPOSITORY).read(path);
  assert.ok(text !== undefined, path);
  return text;
};
const refused = (act: () => unknown, message: string): void =>
  assert.throws(act, { constructor: BandsRefusal, message });

export const SHA = 'a'.repeat(40);
const BREACH = 'ci_test_failure_rate-2026-03-30-3sigma';
const FINDING = {
  breach: BREACH,
  tier: '3sigma',
  breachedAt: '2026-03-30T11:00:00Z',
  run: '900',
  attempt: '1',
  heldAt: '2026-03-31T05:50:00.000Z',
};
const DOCUMENTS: Record<string, { value: unknown; parse: (text: string) => unknown }> = {
  'an alert': {
    value: {
      breach: BREACH,
      metric: 'ci_test_failure_rate',
      tier: '3sigma',
      action: 'propose',
      routes: ['pull_request'],
      breachedAt: '2026-03-30T11:00:00Z',
      reading: { day: '2026-03-30' },
      failures: [{ run: '12', attempt: 1, sha: SHA, first: true }],
      commits: [{ run: '12', sha: SHA }],
    },
    parse: parseAlert,
  },
  'a diagnosis': {
    value: {
      cause: 'A cause.',
      outcome: 'Better.',
      affected: 'Main.',
      questions: 'None.',
      claims: [{ claim: 'It failed.', source: 'run 12' }],
      revert: '',
    },
    parse: (text) => parseDiagnosis(text, () => undefined),
  },
  'a finding': { value: FINDING, parse: parseFinding },
  'the eval suite': { value: { specimens: [{ id: 'review-anchor' }] }, parse: parseSpecimens },
  'a ledger': {
    value: {
      version: 1,
      triage: [
        {
          ...FINDING,
          decision: 'fix',
          decidedAt: '2026-03-31T09:00:00Z',
          reason: 'Main is blocked',
          shipped: { pullRequest: 8, specimen: 'review-anchor', recordedAt: '2026-04-01T09:00:00Z' },
        },
      ],
    },
    parse: parseLedger,
  },
};

/** The document with the value at a path of keys joined by dots; null removes the key. */
export function changed(document: unknown, path: string, value: unknown): string {
  const copy = structuredClone(document);
  const names = path.split('.');
  const last = names.pop()!;
  const holder = names.reduce<Record<string, unknown>>(
    (inner, name) => inner[name] as Record<string, unknown>,
    copy as Record<string, unknown>,
  );
  if (value === null) delete holder[last];
  else holder[last] = value;
  return JSON.stringify(copy);
}

Then(
  'the committed bands of {string} over {int} days are:',
  (metric: string, days: number, table: DataTable) => {
    const bands = parseBands(committed(BANDS));
    assert.deepEqual([bands.metric, bands.baselineDays], [metric, days]);
    const rows = SIGMA_TIERS.map((name) => {
      const band = bands.tiers[name];
      const tools = 'tools' in band ? band.tools : '';
      return [name, band.action, tools, 'routes' in band ? band.routes.join(' ') : ''];
    });
    assert.deepEqual(rows, table.raw());
  },
);

Then('the committed metric loads and every part of its intent is a part of the form of the Plan', () => {
  const { intent } = parseMetric(committed(METRIC));
  const form = parseIntentForm(JSON.parse(committed(intentFormPath())));
  const titles = form.sections.map(({ title }) => title as string);
  for (const title of Object.keys(intent.sections)) assert.ok(titles.includes(title), title);
});

Then('the committed ledger of the triage loads and its specimens are in the eval suite', () => {
  const specimens = parseSpecimens(committed(SPECIMENS));
  assert.ok(specimens.includes('review-anchor'));
  checkSpecimens(parseLedger(committed(LEDGER)), specimens);
});

const bandsWith = (text: string, other: string): string => {
  const original = committed(BANDS);
  assert.ok(original.includes(text), text);
  return original.replace(text, () => other);
};

Then('a copy of the bands with {string} replaced by {string} loads', (text: string, other: string) => {
  const copy = parseBands(bandsWith(text, other));
  assert.notDeepEqual(copy, parseBands(committed(BANDS)));
  if (other === 'rolling_90d') assert.equal(copy.baselineDays, 90);
});

Then('a copy of the bands over {int} days loads with that baseline', (days: number) =>
  assert.equal(parseBands(bandsWith('rolling_30d', `rolling_${days}d`)).baselineDays, days),
);

Then(
  'a copy of the bands with {string} replaced by {string} is refused as {string}',
  (text: string, other: string, refusal: string) =>
    refused(() => parseBands(bandsWith(text, other)), refusal),
);

Then(
  /^a copy of the metric with "([^"]+)" set to (.+) is refused as "([^"]+)"$/,
  (path: string, value: string, refusal: string) => {
    const copy = changed(JSON.parse(committed(METRIC)), path, JSON.parse(value));
    refused(() => parseMetric(copy), refusal);
  },
);

Then(
  /^(an alert|a diagnosis|a finding|a ledger|the eval suite) with "([^"]+)" set to (.+) is refused as "([^"]+)"$/,
  (name: string, path: string, value: string, refusal: string) => {
    const { value: document, parse } = DOCUMENTS[name]!;
    assert.deepEqual(typeof parse(JSON.stringify(document)), 'object');
    refused(() => parse(changed(document, path, JSON.parse(value))), refusal);
  },
);

const diagnosisWith = (cause: string): string => changed(DOCUMENTS['a diagnosis']!.value, 'cause', cause);

Then(
  'a diagnosis whose cause has {int} characters loads and one of {int} is refused as {string}',
  (longest: number, over: number, refusal: string) => {
    const none = () => undefined;
    assert.equal(parseDiagnosis(diagnosisWith('x'.repeat(longest)), none).cause.length, longest);
    refused(() => parseDiagnosis(diagnosisWith('x'.repeat(over)), none), refusal);
  },
);

const claimed = (count: number, claim: number, source: number) =>
  parseDiagnosis(
    changed(
      DOCUMENTS['a diagnosis']!.value,
      'claims',
      Array.from({ length: count }, () => ({ claim: 'c'.repeat(claim), source: 's'.repeat(source) })),
    ),
    () => undefined,
  );
Then(
  'a diagnosis with {int} claims of {int} characters, each with a source of {int}, loads',
  (count: number, claim: number, source: number) =>
    assert.equal(claimed(count, claim, source).claims.length, count),
);
Then('one claim more, or one character more in either, is refused', () => {
  refused(() => claimed(13, 1, 1), 'DIAGNOSIS_REFUSED: claims');
  refused(() => claimed(1, 601, 1), 'DIAGNOSIS_REFUSED: claims.0.claim');
  refused(() => claimed(1, 1, 301), 'DIAGNOSIS_REFUSED: claims.0.source');
});

Then('the shape given to the model asks for the same fields and the same bounds', () => {
  const bounded = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
  const text = bounded(4000);
  assert.deepEqual(JSON.parse(committed('.github/claude-bands/diagnosis.schema.json')), {
    type: 'object',
    additionalProperties: false,
    required: [...ANSWERS, 'claims', 'revert'],
    properties: {
      ...Object.fromEntries(ANSWERS.map((name) => [name, text])),
      claims: {
        type: 'array',
        maxItems: 12,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['claim', 'source'],
          properties: { claim: bounded(600), source: bounded(300) },
        },
      },
      revert: { type: 'string', maxLength: 40 },
    },
  });
});

Then('a diagnosis that quotes a credential is refused as {string}', (refusal: string) => {
  // Joined here, so that no file of the repository holds the shape itself.
  const key = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0'.repeat(2).slice(0, 36);
  refused(() => parseDiagnosis(diagnosisWith(`The log prints ${key}.`), findCredential), refusal);
});

Then('a metric that is not JSON is refused as {string}', (refusal: string) =>
  refused(() => parseMetric('{'), refusal),
);

Then('a ledger that decides one breach twice is refused as {string}', (refusal: string) => {
  const { version, triage } = DOCUMENTS['a ledger']!.value as { version: number; triage: unknown[] };
  refused(() => parseLedger(JSON.stringify({ version, triage: [...triage, ...triage] })), refusal);
});
