import assert from 'node:assert/strict';
import type { StepSessionAudit } from '../../src/step-session-cost.js';
import { Given, Then, stored } from './helpers.js';

Given('the Step host records session costs', function () {
  const step = stored<{ calls: unknown[]; audit?: StepSessionAudit }>(this, 'step');
  const receipts: unknown[] = [];
  this.state['sessionCosts'] = receipts;
  step.audit = {
    beginSession(session) {
      const measures: unknown[] = [];
      receipts.push({ ...session, startedAtCall: step.calls.length, measures });
      return (measure) => measures.push(measure);
    },
  };
});

Then('the Step cost receipts record {string}', function (sessions: string) {
  const builder = 'claude-sonnet-5-5';
  const reviewer = 'claude-opus-5-5';
  const common = {
    resultRead: true,
    completed: true,
    durationSeconds: 12,
    inputTokens: 3,
    outputTokens: 300,
    cacheReadTokens: 1000,
    cacheWriteTokens: 20,
  };
  const build = {
    ...common,
    costUsd: 0.5625,
    costByModel: { [builder]: 0.5, 'claude-haiku-4-5': 0.0625 },
    tokensByModel: { [builder]: null, 'claude-haiku-4-5': null },
  };
  const failed = {
    ...common,
    completed: false,
    inputTokens: 5,
    outputTokens: 7,
    cacheWriteTokens: 9,
    costUsd: 0.5,
    costByModel: { [builder]: 0.5 },
    tokensByModel: { [builder]: null },
  };
  const review = {
    ...common,
    costUsd: 0.25,
    costByModel: { [reviewer]: 0.25 },
    tokensByModel: { [reviewer]: null },
  };
  const generated = (model: string, durationSeconds: number, costUsd: number) => ({
    ...common,
    durationSeconds,
    costUsd,
    inputTokens: 2,
    outputTokens: 100,
    cacheReadTokens: 500,
    cacheWriteTokens: 10,
    costByModel: { [model]: costUsd },
    tokensByModel: { [model]: null },
  });
  const scout = 'claude-haiku-5-5';
  const fixtures = new Map<string, { role: string; model: string; measures: unknown[] }>([
    ['scout', { role: 'scout', model: scout, measures: [generated(scout, 4, 0.0625)] }],
    ['build', { role: 'build', model: builder, measures: [build] }],
    ['failed-build', { role: 'build', model: builder, measures: [failed] }],
    ['fresh', { role: 'fresh', model: reviewer, measures: [generated(reviewer, 7, 0.5)] }],
    ['review', { role: 'review', model: reviewer, measures: [review] }],
    ['interrupted-review', { role: 'review', model: reviewer, measures: [null] }],
  ]);
  const expected = sessions.split(' ').map((name, startedAtCall) => {
    const receipt = fixtures.get(name);
    assert.ok(receipt, name);
    return { ...receipt, startedAtCall };
  });
  // Exact keys exclude report text, structured findings, error details and duplicate completions.
  assert.deepEqual(stored(this, 'sessionCosts'), expected);
});
