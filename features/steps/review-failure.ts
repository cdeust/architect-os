import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * The step "Classify review failure" of claude-review.yml, run as the runner runs it: its `run` text under bash, with
 * RUNNER_TEMP the folder of the trace the action keeps (claude-execution-output.json, a JSON list of the messages of the
 * Agent SDK). The messages below have the shapes of node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts (0.3.326):
 * an assistant message and its `error` (l. 3889), an api_retry system message and its `error` (l. 3860-3868), a
 * result and its `api_error_status` (l. 6383).
 */
const KEY = `${['sk', 'ant', 'api03'].join('-')}-AbCdEfGh123456`;
const PROMPT = 'Review pull request 270 of owner/repo.';
const assistant = (error: string) => ({ type: 'assistant', message: { content: [] }, error });
const result = (status?: unknown) => ({
  type: 'result',
  subtype: 'success',
  is_error: true,
  result: 'API Error',
  ...(status === undefined ? {} : { api_error_status: status }),
});
const answer = { type: 'assistant', message: { content: [{ type: 'text', text: '{}' }] } };
const retry = (error: string) => ({ type: 'system', subtype: 'api_retry', attempt: 1, error });
const json = (messages: unknown) => JSON.stringify(messages);

const TRACES: Record<string, string | undefined> = {
  'an assistant message whose error is rate_limit': json([assistant('rate_limit'), result()]),
  'an assistant message whose error is billing_error': json([assistant('billing_error'), result()]),
  'an assistant message whose error is verification_required': json([assistant('verification_required')]),
  'an assistant message whose error is max_output_tokens': json([assistant('max_output_tokens')]),
  'an assistant message whose error is unknown': json([assistant('unknown'), result()]),
  'an api_retry message whose error is rate_limit': json([
    { type: 'system', subtype: 'api_retry', attempt: 1, error_status: 429, error: 'rate_limit' },
    result(),
  ]),
  'an assistant error authentication_failed and a result of 429': json([
    assistant('authentication_failed'),
    result(429),
  ]),
  'an api_retry rate_limit, an answer, then a result of 400': json([
    retry('rate_limit'),
    answer,
    result(400),
  ]),
  'an api_retry rate_limit, an answer, then a result alone': json([retry('rate_limit'), answer, result()]),
  'an answer, then an api_retry rate_limit and a result alone': json([answer, retry('rate_limit'), result()]),
  'an api_retry rate_limit, then a result that succeeded': json([
    retry('rate_limit'),
    { ...result(), is_error: false },
  ]),
  'an api_retry rate_limit and no result': json([retry('rate_limit')]),
  'an api_retry rate_limit, then a result without is_error': json([
    retry('rate_limit'),
    { type: 'result', subtype: 'error_during_execution' },
  ]),
  'an api_retry overloaded, then a result of 429': json([retry('overloaded'), result(429)]),
  'an api_retry overloaded, then rate_limit, and a result alone': json([
    retry('overloaded'),
    retry('rate_limit'),
    result(),
  ]),
  'an api_retry whose error is unknown, and a result alone': json([retry('unknown'), result()]),
  'an api_retry whose error is not a word, and a result alone': json([
    { ...retry('rate_limit'), error: ['rate_limit'] },
    result(),
  ]),
  'an assistant message whose error is not a word': json([
    { ...assistant('rate_limit'), error: ['rate_limit'] },
    result(),
  ]),
  'an assistant error rate_limit, then an api_retry overloaded': json([
    assistant('rate_limit'),
    retry('overloaded'),
    result(),
  ]),
  'entries that are not messages, then an api_retry rate_limit': json([
    'text',
    7,
    null,
    retry('rate_limit'),
    [answer],
    result(),
    'tail',
  ]),
  'an assistant error rate_limit, an answer, then a result alone': json([
    assistant('rate_limit'),
    answer,
    result(),
  ]),
  'a result alone, of status 429': json([result(429)]),
  'a result alone, of status 400': json([result(400)]),
  'a result alone, of status 401': json([result(401)]),
  'a result alone, of status 403': json([result(403)]),
  'a result alone, of status 402': json([result(402)]),
  'a result alone, of status 404': json([result(404)]),
  'a result alone, of status 500': json([result(500)]),
  'a result alone, of status 529': json([result(529)]),
  'a result alone, of status 599': json([result(599)]),
  'a result alone, of status 99': json([result(99)]),
  'a result alone, of status 100': json([result(100)]),
  'a result of status 401, then a last result of status 429': json([result(401), result(429)]),
  'a result alone, of status 418': json([result(418)]),
  'a result alone, without a status': json([{ type: 'system', subtype: 'init' }, result()]),
  'a result alone, its status the string 429': json([result('429')]),
  'a result alone, its status true': json([result(true)]),
  'a result alone, of status 1000': json([result(1000)]),
  'no file': undefined,
  'a text that is not JSON': '{"type": "result",',
  'an object instead of a list of messages': json(result(429)),
  'a trace whose result of status 400 quotes a key and the prompt': json([
    { type: 'user', message: { content: PROMPT } },
    { ...result(400), result: `API Error: 400 ${KEY} ${PROMPT}` },
  ]),
};

interface Classified {
  status: number | null;
  stdout: string;
  stderr: string;
}

function classifyStep(): string {
  const review = parse(readFileSync(join(ROOT, '.github/workflows/claude-review.yml'), 'utf8')) as {
    jobs: { review: { steps: { name: string; run?: string }[] } };
  };
  const run = review.jobs.review.steps.find((step) => step.name === 'Classify review failure')?.run;
  assert.ok(run !== undefined, 'claude-review.yml holds no step "Classify review failure"');
  return run;
}

When('the failure of the Claude review is classified on a trace that/whose {}', function (situation: string) {
  const name = situation.startsWith('holds ')
    ? situation.slice('holds '.length)
    : `a trace whose ${situation}`;
  assert.ok(name in TRACES, `no trace written for "${name}"`);
  const temp = mkdtempSync(join(tmpdir(), 'aos-review-failure-'));
  try {
    const trace = TRACES[name];
    if (trace !== undefined) writeFileSync(join(temp, 'claude-execution-output.json'), trace);
    const ran = spawnSync('bash', ['-e', '-c', classifyStep()], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', RUNNER_TEMP: temp },
    });
    this.state['classified'] = {
      status: ran.status,
      stdout: ran.stdout,
      stderr: ran.stderr,
    } satisfies Classified;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

Then(
  'the classification writes the category {string} and the status {string}',
  function (category: string, status: string) {
    const ran = stored<Classified>(this, 'classified');
    assert.equal(ran.status, 0, ran.stderr);
    const expected = [`::notice title=Claude review failure::${category}`];
    if (status !== '') expected.push(`::notice title=Claude review status::${status}`);
    assert.deepEqual(ran.stdout.trimEnd().split('\n'), expected);
  },
);

Then('the classification writes nothing of the trace', function () {
  const ran = stored<Classified>(this, 'classified');
  for (const text of [ran.stdout, ran.stderr]) {
    assert.ok(!text.includes('sk-ant'), 'the log holds the key');
    assert.ok(!text.includes('pull request 270'), 'the log holds the prompt');
    assert.ok(!text.includes('API Error'), 'the log holds the text of the result');
  }
});
