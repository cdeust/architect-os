// Use only in-memory endpoints. No credential, credential file or external request is needed.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer, request as local } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { mock } from 'node:test';
import { openaiEnabled, openaiHost } from '../../scripts/openai-host.mjs';
import { identityRefusalStage, workloadIdentity } from '../../scripts/openai-wif.mjs';
import { qualifyOpenAI } from '../../scripts/qualify-openai.mjs';
import { responsesBody, textFields } from '../../packages/sandbox/dist/src/responses-text.js';
import { finalText } from '../../packages/sandbox/dist/src/responses-conversation.js';
import { driveSpec } from '../../tools/define/dist/src/application/drive-spec.js';
import { openaiGrantSessions } from '../../tools/define/dist/src/infrastructure/openai-sessions.js';
import { providerSessions } from '../../tools/define/dist/src/infrastructure/provider-sessions.js';
import { specHostJournal, specPlanningConfig } from '@architect-os/contracts';
import {
  accessToken,
  api,
  build,
  capped,
  environment,
  exchange,
  exhausted,
  grant,
  jobToken,
  journalOf,
  logged,
  now,
  oidc,
  ref,
  repo,
  review,
  root,
  scrubbed,
  sentBody,
  server,
  strays,
  trial,
  urls,
} from './openai-api.mjs';

const unanswered = { unanswered: 'usage unknown' };
/** The host on its own clients: only the call to the model leaves by the one that waits for it in silence. */
async function silence() {
  const env = environment('generate-openai', 'plan');
  const options = {};
  const { transport, calls } = server(env, options);
  const model = api + '/responses';
  mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === model) throw Error('fetch gives up on a model that thinks in silence');
    return transport(url, init);
  });
  const stand = createServer(async (request, response) => {
    const body = Buffer.concat(await request.toArray()).toString();
    const { method, headers } = request;
    const signal = AbortSignal.timeout(5000);
    const answer = await transport(model, {
      method,
      headers,
      body,
      signal,
      redirect: 'error',
      cache: 'no-store',
    });
    const text = await answer.text();
    // The rest comes after the status, as it can from a network.
    response.writeHead(answer.status, Object.fromEntries(answer.headers)).write(text.slice(0, 9));
    setTimeout(() => response.end(text.slice(9)), 50);
  }).listen(0, '127.0.0.1');
  await once(stand, 'listening');
  mock.method(https, 'request', (url, { agent: _agent, ...options }, answered) => {
    assert.equal(url, model);
    return local('http://127.0.0.1:' + stand.address().port, options, answered);
  });
  syncBuiltinESMExports();
  try {
    const host = openaiHost(env);
    assert.equal((await host.answer(build, 'p', 30, 'high')).text, 'A message');
    // This client gives the text of a 429 too, and the host reads its reason.
    options.limit = exhausted;
    await assert.rejects(host.answer(build, 'q', 30), { message: 'HOSTED_OPENAI_CREDIT_EXHAUSTED' });
  } finally {
    stand.close();
  }
  assert.deepEqual(calls, [0, 1, 2, 0, 1, 3, 0, 1, 2, 0, 1, 3]);
}
async function identity() {
  const env = environment('qualify', 'identity');
  delete env.AOS_OPENAI_GRANT;
  const { transport, calls } = server(env);
  assert.equal(await qualifyOpenAI(env, [], transport), 0);
  assert.deepEqual(calls, [0, 1]);
  scrubbed(env);
  const also = environment('qualify', 'identity');
  assert.throws(() => openaiHost(also, transport), /HOSTED_OPENAI_GRANT_REFUSED/);
  await assert.rejects(qualifyOpenAI(environment('qualify', 'identity'), ['build-anchor:1'], transport));
  await assert.rejects(qualifyOpenAI(environment('qualify', 'specimens'), ['review-anchor:3'], transport));
  assert.deepEqual(calls, [0, 1]);
}
async function diagnostics() {
  const forged = {
    stage: accessToken,
    get message() {
      assert.fail('must not inspect an untrusted exception');
    },
  };
  assert.equal(identityRefusalStage('identity', forged), undefined);
  const check = (expected) => (error) => {
    assert.equal(identityRefusalStage('identity', error), expected);
    assert.equal(identityRefusalStage('specimens', error), undefined);
    assert.equal(identityRefusalStage(undefined, error), undefined);
    return true;
  };
  for (const [expected, changes, options, failAt] of [
    ['job', { GITHUB_RUN_ATTEMPT: '2' }],
    ['credentials', { OPENAI_API_KEY: accessToken }],
    ['github-url', { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://example.org/' + jobToken }],
    ['github-request', {}, {}, 0],
    ['github-http', {}, {}, 0],
    ['github-reply', {}, {}, 0],
    ['github-claims', {}, { claims: { aud: accessToken } }],
    ['openai-request', {}, {}, 1],
    ['openai-http', {}, {}, 1],
    ['openai-reply', {}, {}, 1],
    ['token-contract', {}, { exchange: { refresh_token: accessToken } }],
    ['token-lifetime', {}, { exchange: { expires_at: now + 600 } }],
    [
      'token-scope: api.model.request api.model.read',
      {},
      { exchange: { scope: 'api.model.request api.model.read' } },
    ],
    ['token-scope: absent', {}, { exchange: { scope: undefined } }],
  ]) {
    const env = environment('qualify', 'identity', {}, changes);
    const { transport } = server(env, options);
    const calls = [];
    const endpoint = async (url, init) => {
      const index = urls.indexOf(url);
      calls.push(index);
      if (index !== failAt) return transport(url, init);
      if (expected.endsWith('-request')) throw forged;
      if (expected.endsWith('-http')) return Response.json({ error: accessToken }, { status: 403 });
      return new Response(accessToken, { headers: { 'content-type': 'application/json' } });
    };
    await assert.rejects(qualifyOpenAI(env, [], endpoint), check(expected));
    scrubbed(env);
    const local = ['job', 'credentials', 'github-url'].includes(expected);
    assert.deepEqual(calls, local ? [] : expected.startsWith('github-') ? [0] : [0, 1]);
  }
  const env = environment('qualify', 'identity');
  const { transport, calls } = server(env);
  await assert.rejects(workloadIdentity(env, transport)(AbortSignal.abort(forged)), check('interrupted'));
  assert.deepEqual(calls, []);
}
const malformedIdentifiers = ['sk-test', 'svc test', ' svc', 'svc\n', undefined];
const malformedNumbers = ['0', '01', 'x1', '1x', undefined];
async function authority() {
  const later = { GITHUB_RUN_ATTEMPT: '12', STAGE_ATTEMPT: '12' };
  assert.ok(workloadIdentity(environment('generate-openai', 'spec', {}, later)));
  for (const changes of [
    { GITHUB_REF: 'refs/heads/another' },
    { GITHUB_REPOSITORY: 'other/architect-os' },
    { GITHUB_ACTIONS: 'false' },
    { GITHUB_WORKFLOW_REF: 'elsewhere' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_ACTOR: 'elsewhere' },
    { GITHUB_TRIGGERING_ACTOR: 'someone' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions.githubusercontent.com.example.org/' },
    { ACTIONS_ID_TOKEN_REQUEST_URL: oidc + '&audience=elsewhere' },
    { ACTIONS_ID_TOKEN_REQUEST_URL: oidc.replace('https', 'http') },
    { OPENAI_API_KEY: 'invalid' },
    { ANTHROPIC_API_KEY: 'invalid' },
    { CLAUDE_CODE_OAUTH_TOKEN: 'invalid' },
    { OPENAI_ADMIN_KEY: 'invalid' },
    { CODEX_API_KEY: 'invalid' },
    { AOS_OPENAI_SERVICE_ACCOUNT_ID: '' },
    ...malformedIdentifiers.map((id) => ({ AOS_OPENAI_SERVICE_ACCOUNT_ID: id })),
    ...malformedIdentifiers.map((id) => ({ AOS_OPENAI_IDENTITY_PROVIDER_ID: id })),
    { ACTIONS_ID_TOKEN_REQUEST_TOKEN: '' },
    { ACTIONS_ID_TOKEN_REQUEST_TOKEN: undefined },
    ...['main', 'a'.repeat(41), 'x' + 'a'.repeat(40), undefined].map((sha) => ({ GITHUB_SHA: sha })),
    ...malformedNumbers.map((run) => ({ GITHUB_RUN_ID: run })),
  ]) {
    const env = environment('qualify', 'identity', {}, changes);
    const { transport, calls } = server(env);
    await assert.rejects(qualifyOpenAI(env, [], transport), { message: 'HOSTED_OPENAI_IDENTITY_REFUSED' });
    scrubbed(env);
    assert.deepEqual(calls, []);
  }
  for (const changes of [
    { GITHUB_JOB: 'generate-spec' },
    { STAGE: 'build' },
    { STAGE_ATTEMPT: '0' },
    { AOS_STAGE_PROVIDER: 'anthropic' },
    { GITHUB_JOB: 'build-openai' },
    ...malformedNumbers.map((attempt) => ({ GITHUB_RUN_ATTEMPT: attempt, STAGE_ATTEMPT: attempt })),
  ]) {
    const env = environment('generate-openai', 'spec', {}, changes);
    assert.throws(() => workloadIdentity(env, server(env).transport), /HOSTED_OPENAI_IDENTITY_REFUSED/);
  }
  for (const claims of [
    { iss: 'wrong' },
    { aud: 'wrong' },
    { ref: 'wrong' },
    { runner_environment: 'self-hosted' },
    { environment: 'claude-bot' },
    { repository: 'a/fork' },
    { event_name: 'push' },
    { workflow_ref: 'wrong' },
    { sha: 'b'.repeat(40) },
    { run_id: '0' },
    { run_attempt: '2' },
    { exp: now - 1 },
  ]) {
    const env = environment('qualify', 'identity');
    const { transport, calls } = server(env, { claims });
    await assert.rejects(qualifyOpenAI(env, [], transport), { message: 'HOSTED_OPENAI_EXCHANGE_REFUSED' });
    assert.deepEqual(calls, [0]);
  }
  for (const exchange of [
    { token_type: 'other' },
    { issued_token_type: 'other' },
    { scope: 'api.model.request api.model.read' },
    { scope: '' },
    { expires_in: 0 },
    { expires_at: now + 600 },
    { expires_at: now - 1 },
    { refresh_token: 'unexpected' },
    { access_token: 'invalid bearer' },
    { access_token: undefined },
  ]) {
    const env = environment('qualify', 'identity');
    const { transport, calls } = server(env, { exchange });
    await assert.rejects(qualifyOpenAI(env, [], transport), { message: 'HOSTED_OPENAI_EXCHANGE_REFUSED' });
    assert.deepEqual(calls, [0, 1]);
  }
  const bad = async () => {
    throw Error(accessToken);
  };
  await assert.rejects(qualifyOpenAI(environment('qualify', 'identity'), [], bad), {
    message: 'HOSTED_OPENAI_EXCHANGE_REFUSED',
  });
}
// Script only the MCP exchange and HTTP endpoints. The real Spec driver selects accounts,
// reserves the batch, journals it and returns the ordered receipts to the producer.
async function panelTrial(options = {}) {
  const env = environment('generate-openai', 'plan');
  const serverSide = server(env, options);
  const journal = join(root, 'state', 'openai', env.GITHUB_RUN_ID + '-1-generate-openai.jsonl');
  const rows = () =>
    existsSync(journal)
      ? readFileSync(journal, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  const before = [];
  const host = openaiHost(env, async (url, init) => {
    if (url === urls[3]) before.push(rows().filter((row) => row.counted));
    const response = await serverSide.transport(url, init);
    if (url === urls[2] && options.expire) Date.now = () => grant.expiresAt * 1000;
    return response;
  });
  const dispatcher = providerSessions('api-grant', { openai: openaiGrantSessions(host) });
  const role = (model) => ({
    route: { model, provider: 'openai' },
    account: host.account,
    billing: 'api-grant',
    quota: 2,
  });
  const config = specPlanningConfig.parse({
    bundle_sha256: 'a'.repeat(64),
    feature_description: 'Review a proposal',
    plan_step: 'audit',
    drafter: role(build),
    reviewer: role(review),
    panel_reviewer: role('gpt-6.1-sol'),
  });
  const batch = {
    kind: 'spawn_subagents',
    purpose: 'review',
    batch_id: 'pair',
    invocations: [config.reviewer, config.panel_reviewer].map(({ route }, index) => ({
      invocation_id: 'judge-' + index,
      subagent_type: 'judge',
      description: 'Review',
      prompt: 'Review ' + index,
      model: route.model,
      model_route: route,
      isolation: 'none',
      effort: index ? 'medium' : 'high',
    })),
  };
  const run_id = 'run_panel_pair';
  let state, result;
  const clock = Date.now;
  try {
    await driveSpec(
      {
        ...dispatcher,
        async checkStartup() {},
        load: () => undefined,
        save(value) {
          state = specHostJournal.parse(structuredClone(value));
        },
        async call(tool, args) {
          if (tool === 'start_pipeline') return JSON.stringify({ run_id });
          if (tool === 'submit_action_result') {
            assert.equal(result, undefined);
            result = args.result;
            return JSON.stringify({ run_id });
          }
          assert.equal(tool, 'get_pipeline_state');
          const action = result ? { kind: 'failed', step: 'audit', reason: 'end' } : batch;
          const count = result ? 1 : batch.invocations.length;
          return JSON.stringify({
            run_id,
            action,
            __page: { offset: 0, count, total: count, next_offset: null },
          });
        },
      },
      config,
      false,
    );
  } finally {
    Date.now = clock;
  }
  const entry = state.history[0];
  assert.deepEqual(result, entry.result);
  return { ...serverSide, rows: rows(), before, host, entry, responses: result.responses };
}
async function panels() {
  for (const [opts, shown] of [
    [{ expire: true }, []],
    [{ countLimit: exhausted }, ['HOSTED_OPENAI_CREDIT_EXHAUSTED']],
  ]) {
    logged.length = 0;
    const refused = await panelTrial(opts);
    assert.deepEqual(logged, shown);
    assert.deepEqual(refused.before, []);
    assert.deepEqual(refused.rows, []);
    assert.deepEqual(refused.entry.reservations, []);
    assert.deepEqual(refused.entry.receipts, []);
    assert.deepEqual(
      refused.responses,
      [0, 1].map((i) => ({
        invocation_id: 'judge-' + i,
        error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED',
      })),
    );
  }
  const served = await panelTrial();
  const reserved = [
    { request: 1, counted: 3 },
    { request: 2, counted: 3 },
  ];
  assert.deepEqual(served.before, [reserved, reserved]);
  assert.deepEqual(served.rows.slice(0, 2), reserved);
  // Each receipt closes its own reservation.
  assert.deepEqual(
    served.rows
      .slice(2)
      .map(({ request, model, inputTokens, outputTokens }) => [request, model, inputTokens, outputTokens])
      .sort(),
    [
      [1, review, 3, 2],
      [2, 'gpt-6.1-sol', 3, 2],
    ],
  );
  assert.equal(served.entry.reservations.length, 2);
  assert.deepEqual(
    served.responses.map((reply) => reply.model_receipt.model),
    [review, 'gpt-6.1-sol'],
  );
  assert.equal(await served.host.ready(review), true);
  const limited = await panelTrial({ limit: exhausted });
  assert.equal(await limited.host.ready(review), false);
  // Neither was answered, and the reason of a 429 does not say what it used.
  assert.deepEqual(limited.rows.slice(0, 2), reserved);
  assert.deepEqual(new Set(limited.rows.slice(2).map((row) => row.unanswered)), new Set(['usage unknown']));
  assert.ok(limited.before.length >= 1 && limited.before.length <= 2);
  assert.ok(limited.responses.every((reply) => reply.error === 'SPEC_NATIVE_RECEIPT_REFUSED'));
  const calls = [...limited.calls];
  await assert.rejects(limited.host.answer(review, 'retry', 30), {
    message: 'HOSTED_OPENAI_CREDIT_EXHAUSTED',
  });
  await assert.rejects(limited.host.reserveBatch([], 30), { message: 'HOSTED_OPENAI_CREDIT_EXHAUSTED' });
  assert.deepEqual(limited.calls, calls);
  const env = environment('generate-openai', 'plan');
  const { transport, calls: none } = server(env);
  const known = { model: review, prompt: 'p' };
  for (const prompts of [[], [known, { model: 'other', prompt: 'p' }]])
    await assert.rejects(openaiHost({ ...env }, transport).reserveBatch(prompts, 30), {
      message: 'HOSTED_OPENAI_BUDGET',
    });
  assert.deepEqual(none, []);
}
// One permission that OpenAI documents as enough to create a response, alone or beside others of the
// same resource, known or not. The order carries no meaning.
const sufficient = [
  'api.responses.write',
  'api.model.request',
  'api.model.request model.request',
  'model.request api.model.request',
  'api.responses.write api.responses.read',
  'api.responses.read api.responses.write',
  'api.responses.not_documented api.responses.write',
  'api.responses.write api.model.request',
  'model.request api.responses.write',
  'api.responses.read api.model.request',
  'api.responses.write responses.write',
  'responses.read api.model.request',
];
const long = 'api.' + 'very_long_'.repeat(400) + 'name.read';
// Each scope the host refuses, with everything it may print about it.
const refusedScopes = [
  ['api.model.read api.model.request', 'api.model.read api.model.request'],
  ['api.responses.write api.model.read', 'api.responses.write api.model.read'],
  ['api.files.read api.responses.write', 'api.files.read api.responses.write'],
  ['api.responses.write api.groups.write', 'api.responses.write api.groups.write'],
  ['api.responses.write api.responses', 'api.responses.write api.responses'],
  ['api.responses.write api.responses.read.all', 'api.responses.write api.responses.read.all'],
  ['api.responses.write other.api.responses.read', 'api.responses.write other.api.responses.read'],
  ['api.responses.write api.responsesx.read', 'api.responses.write api.responsesx.read'],
  ['api.responses.write api.model.requests', 'api.responses.write api.model.requests'],
  ['api.responses.write other.model.request', 'api.responses.write other.model.request'],
  ['api.responses.write model.requests', 'api.responses.write model.requests'],
  ['api.responses.writer', 'api.responses.writer'],
  // Without its prefix, a name comes with a sufficient permission and never stands for one.
  ['responses.write', 'responses.write'],
  ['responses.write model.request', 'responses.write model.request'],
  ['api.responses.write other.responses.write', 'api.responses.write other.responses.write'],
  ['api.responses.write responses.write.all', 'api.responses.write responses.write.all'],
  ['api.responses.write responses', 'api.responses.write (1 withheld)'],
  ['api.responses.write model.read', 'api.responses.write model.read'],
  ['api.model.request model.request api.files.read', 'api.model.request model.request api.files.read'],
  ['api.responses.write api.responses.write', 'api.responses.write api.responses.write'],
  [
    'api.responses.write api.responses.read api.responses.read',
    'api.responses.write api.responses.read api.responses.read',
  ],
  ['api.responses.read', 'api.responses.read'],
  ['api.responses.read model.request', 'api.responses.read model.request'],
  ['model.request', 'model.request'],
  ['files.content.read api.vector_store.read', 'files.content.read api.vector_store.read'],
  [long, long],
  [undefined, 'absent'],
  [null, 'not text'],
  [['api.responses.write'], 'not text'],
  [{ toString: 'api.responses.write' }, 'not text'],
  ['', '(1 withheld)'],
  ['api.responses.write ', 'api.responses.write (1 withheld)'],
  ['api.responses.write api.responses.', 'api.responses.write (1 withheld)'],
  ['api.responses.write api.responses.READ', 'api.responses.write (1 withheld)'],
  ['api.responses.write\tapi.files.read', '(1 withheld)'],
  ['api.responses.write\n', '(1 withheld)'],
  ['api.responses.write\n::error::forged', '(1 withheld)'],
  ['api.files.read \u001b[31mapi.files.write', 'api.files.read (1 withheld)'],
  ['responses api. .write api..read', '(4 withheld)'],
  [accessToken + ' api.files.read ' + jobToken, 'api.files.read (2 withheld)'],
  [grant.serviceAccountId + ' ' + grant.identityProviderId + ' sk-proj-abc.def', '(3 withheld)'],
  ['eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln API.files.read api.files.2', '(3 withheld)'],
];
async function scopes() {
  for (const scope of sufficient) {
    const env = environment('qualify', 'identity');
    const { calls, transport } = server(env, { exchange: { scope } });
    assert.equal(await qualifyOpenAI(env, [], transport), 0);
    assert.deepEqual(calls, [0, 1]);
  }
  for (const [scope, shown] of refusedScopes) {
    const env = environment('qualify', 'identity');
    const { calls, transport } = server(env, { exchange: { scope } });
    await assert.rejects(qualifyOpenAI(env, [], transport), (error) => {
      assert.equal(error.message, 'HOSTED_OPENAI_EXCHANGE_REFUSED');
      assert.equal(identityRefusalStage('identity', error), 'token-scope: ' + shown);
      assert.equal(identityRefusalStage('specimens', error), undefined);
      return true;
    });
    assert.deepEqual(calls, [0, 1]);
  }
  // A token can have the form of a name. Neither it nor a piece of it is ever shown.
  const named = {
    access_token: 'fixture.access.token',
    scope: 'fixture.access.token access.token api.files.read',
  };
  const env = environment('qualify', 'identity');
  await assert.rejects(qualifyOpenAI(env, [], server(env, { exchange: named }).transport), (error) => {
    assert.equal(identityRefusalStage('identity', error), 'token-scope: api.files.read (2 withheld)');
    return true;
  });
}
// A reply counts only if its status, its type and its shape all say what they should.
async function replies() {
  const altered = (index, env, { type = 'application/json', status = 200, change = {} }) => {
    const { calls, transport } = server(env);
    const endpoint = async (url, init) => {
      const response = await transport(url, init);
      if (url !== urls[index]) return response;
      const body = Buffer.from(JSON.stringify({ ...(await response.json()), ...change }));
      return new Response(body, { status, headers: type ? { 'content-type': type } : {} });
    };
    return { calls, endpoint };
  };
  const refusals = [
    { status: 201 },
    { type: null },
    { type: 'text/html' },
    { type: 'application/jsonp' },
    { type: 'text/html, application/json' },
  ];
  const accepted = [{ type: 'application/json;charset=utf-8' }, { type: 'application/json ; charset=utf-8' }];
  for (const index of [0, 1]) {
    for (const reply of accepted) {
      const env = environment('qualify', 'identity');
      assert.equal(await qualifyOpenAI(env, [], altered(index, env, reply).endpoint), 0);
    }
    for (const reply of refusals) {
      const env = environment('qualify', 'identity');
      const { calls, endpoint } = altered(index, env, reply);
      await assert.rejects(qualifyOpenAI(env, [], endpoint), { message: 'HOSTED_OPENAI_EXCHANGE_REFUSED' });
      assert.deepEqual(calls, [0, 1].slice(0, index + 1));
    }
  }
  for (const reply of [...refusals, { change: { object: 'response' } }, { change: { input_tokens: 0 } }]) {
    const env = environment();
    const { calls, endpoint } = altered(2, env, reply);
    const host = openaiHost(env, endpoint);
    await assert.rejects(host.answer(build, 'p', 30), { message: 'HOSTED_OPENAI_RESPONSE_REFUSED' });
    assert.deepEqual(calls, [0, 1, 2]);
  }
  // A panel whose count is refused ends the host, like any other refusal.
  const env = environment('generate-openai', 'plan');
  const host = openaiHost(env, altered(2, env, { status: 201 }).endpoint);
  await assert.rejects(host.reserveBatch([{ model: review, prompt: 'p' }], 30), {
    message: 'HOSTED_OPENAI_BUDGET',
  });
  assert.equal(await host.ready(review), false);
  // The launcher's first check of the identity asks for a token, and nothing else.
  for (const scope of ['api.responses.write', 'api.files.read']) {
    const env = environment('qualify', 'specimens');
    const { calls, transport } = server(env, { exchange: { scope } });
    const checked = openaiHost(env, transport).probe(new AbortController().signal);
    if (scope === 'api.files.read')
      await assert.rejects(checked, { message: 'HOSTED_OPENAI_EXCHANGE_REFUSED' });
    else await checked;
    assert.deepEqual(calls, [0, 1]);
  }
}
async function lifetimes() {
  const probe = (expires_at, at, after = exchange) => {
    const env = environment('qualify', 'identity');
    const { transport } = server(env, { exchange: { expires_at } });
    return qualifyOpenAI(env, [], async (url, init) => {
      const response = await transport(url, init);
      if (url === after && at) Date.now = () => at;
      return response;
    });
  };
  const over = (error) => identityRefusalStage('identity', error) === 'token-lifetime';
  const ended = (error) => identityRefusalStage('identity', error) === 'github-claims';
  // As long as the job identity, never longer.
  assert.equal(await probe(now + 300), 0);
  await assert.rejects(probe(now + 301), over);
  // Alive to its last millisecond, over at its exact time.
  const clock = Date.now;
  try {
    assert.equal(await probe(now + 240, (now + 240) * 1000 - 1), 0);
    Date.now = clock;
    await assert.rejects(probe(now + 240, (now + 240) * 1000), over);
    Date.now = clock;
    // The job identity itself, read before it is exchanged.
    assert.equal(await probe(now + 300, (now + 300) * 1000 - 1, urls[0]), 0);
    Date.now = clock;
    await assert.rejects(probe(now + 300, (now + 300) * 1000, urls[0]), ended);
  } finally {
    Date.now = clock;
  }
}
// Every job that sends an input stops at the exchange when the scope is refused.
async function scopedJobs() {
  const panel = async (host) => {
    const [turn] = await host.reserveBatch([{ model: review, prompt: 'Review input', effort: 'high' }], 30);
    return turn();
  };
  const execution = (model) => async (host) => {
    const fields = textFields(model, 'Instructions', 'Step input', 'high');
    const turn = await host.turn(fields, 30, new AbortController().signal, () => {});
    return { text: finalText(turn.output) };
  };
  for (const [job, stage, submit] of [
    ['generate-openai', 'spec', (host) => host.answer(build, 'Spec input', 30)],
    ['generate-openai', 'plan', panel],
    ['build-openai', 'build', execution(build)],
    ['build-openai', 'build', execution(review)],
  ]) {
    for (const scope of [...sufficient, 'api.responses.write api.files.read', undefined]) {
      const env = environment(job, stage);
      const { calls, transport } = server(env, { exchange: { scope } });
      const host = openaiHost(env, transport);
      if (sufficient.includes(scope)) {
        assert.equal((await submit(host)).text, 'A message');
        assert.deepEqual(calls, [0, 1, 2, 0, 1, 3]);
      } else {
        const message = submit === panel ? 'HOSTED_OPENAI_BUDGET' : 'HOSTED_OPENAI_RESPONSE_REFUSED';
        await assert.rejects(submit(host), { message });
        assert.deepEqual(calls, [0, 1]);
      }
      scrubbed(env);
    }
  }
}
// The driver holds its reserved turns for as long as it wants. Only the host knows what has changed since.
async function heldPanel() {
  const held = async (options) => {
    const env = environment('generate-openai', 'plan');
    const { calls, transport } = server(env, options);
    const host = openaiHost(env, transport);
    const turns = await host.reserveBatch([{ model: review, prompt: 'p', effort: 'high' }], 30);
    return { env, calls, turn: turns[0] };
  };
  const clock = Date.now;
  for (const [left, sent] of [
    [1, true],
    [0, false],
  ]) {
    // Its identity is still good then: the declaration alone ends it.
    const { env, calls, turn } = await held({
      claims: { exp: grant.expiresAt + 300 },
      exchange: { expires_at: grant.expiresAt + 240 },
    });
    Date.now = () => grant.expiresAt * 1000 - left;
    try {
      if (sent) assert.equal((await turn()).text, 'A message');
      else await assert.rejects(turn(), { message: 'HOSTED_OPENAI_RESPONSE_REFUSED' });
    } finally {
      Date.now = clock;
    }
    assert.deepEqual(calls, sent ? [0, 1, 2, 0, 1, 3] : [0, 1, 2]);
    if (!sent) assert.deepEqual(journalOf(env)[1], { request: 1, unanswered: 'usage unknown' });
  }
  // An answer billed for more than its count is paid for: it is used, and the journal has both numbers.
  const { env, turn } = await held({ count: 2 });
  assert.equal((await turn()).receipt.inputTokens, 3);
  assert.deepEqual(
    journalOf(env).map(({ counted, inputTokens }) => counted ?? inputTokens),
    [2, 3],
  );
}
// One reservation pays for one request, however often and whenever its turn is called.
async function singleUse() {
  const again = { message: 'HOSTED_OPENAI_BUDGET' };
  for (const limit of [undefined, capped]) {
    const env = environment('generate-openai', 'plan');
    const { calls, answers, transport } = server(env, { limit });
    const host = openaiHost(env, transport);
    const [turn, other] = await host.reserveBatch(
      [
        { model: review, prompt: 'one' },
        { model: build, prompt: 'other' },
      ],
      30,
    );
    const sent = () => calls.filter((index) => index === 3).length;
    const first = turn();
    await assert.rejects(turn(), again);
    if (limit) await assert.rejects(first, { message: 'HOSTED_OPENAI_LIMIT_REACHED' });
    else assert.equal((await first).receipt.model, review);
    await assert.rejects(turn(), again);
    assert.equal(sent(), 1);
    if (limit) {
      // The other member, called once the host has stopped, sends nothing and closes its reservation.
      await assert.rejects(other(), { message: 'HOSTED_OPENAI_LIMIT_REACHED' });
      assert.equal(sent(), 1);
      const closed = [1, 2].map((request) => ({ request, unanswered: 'usage unknown' }));
      assert.deepEqual(journalOf(env).slice(2), closed);
      continue;
    }
    // The other member of the panel keeps its own turn.
    assert.equal((await other()).receipt.model, build);
    await assert.rejects(other(), again);
    assert.equal(sent(), 2);
    assert.equal(new Set(answers.map(({ model }) => model)).size, 2);
  }
}
// The signal given to the transport is what stops a request. A model that never answers waits for it alone.
async function deadlines() {
  const silent = (expiresAt) => {
    const env = environment('generate-openai', 'plan', { expiresAt });
    const { transport } = server(env, { limit: capped });
    const sent = Promise.withResolvers();
    let interrupted = false;
    const host = openaiHost(env, async (url, init) => {
      if (url !== urls[3] || sentBody(init).model !== build) return transport(url, init);
      sent.resolve();
      // The refused turn aborts the signal as well: only what ended the wait counts.
      interrupted = await new Promise((ended) => {
        const patience = setTimeout(ended, 5000, false);
        init.signal.addEventListener('abort', () => {
          clearTimeout(patience);
          ended(true);
        });
      });
      throw Error();
    });
    return { host, sent: sent.promise, interrupted: () => interrupted };
  };
  const refused = { message: 'HOSTED_OPENAI_RESPONSE_REFUSED' };
  const limited = { message: 'HOSTED_OPENAI_LIMIT_REACHED' };
  const slow = silent(grant.expiresAt);
  await assert.rejects(slow.host.answer(build, 'p', 1), refused);
  assert.ok(slow.interrupted(), 'the time limit of the turn');
  const ending = silent(Math.ceil(Date.now() / 1000) + 1);
  await assert.rejects(ending.host.answer(build, 'p', 30), refused);
  assert.ok(ending.interrupted(), 'the end of the declaration');
  const pair = silent(grant.expiresAt);
  const first = assert.rejects(pair.host.answer(build, 'p', 30), limited);
  await pair.sent;
  await assert.rejects(pair.host.answer(review, 'p', 30), limited);
  await first;
  assert.ok(pair.interrupted(), 'the refusal of another request');
}
/** A reply as the network gives it: its status first, then its text, which ends with the signal of its request. */
function slowReply(status, text, onRead = () => {}) {
  const started = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  let body;
  const reply = ({ signal }) => {
    let read = false;
    const source = {
      start(controller) {
        body = controller;
        signal.addEventListener('abort', () => controller.error(signal.reason));
      },
      pull(controller) {
        if (read) return;
        read = true;
        onRead();
        controller.enqueue(Buffer.from(text.slice(0, 9)));
      },
      cancel() {
        cancelled.resolve();
        throw Error('a connection that is already lost');
      },
    };
    // Nothing is prepared ahead: the first `pull` is the first read.
    const stream = new ReadableStream(source, { highWaterMark: 0 });
    setImmediate(started.resolve);
    return new Response(stream, { status, headers: { 'content-type': 'application/json' } });
  };
  const finish = () => {
    body.enqueue(Buffer.from(text.slice(9)));
    body.close();
  };
  return { reply, finish, started: started.promise, cancelled };
}
const limitText = (code) => JSON.stringify({ error: { message: accessToken, code } });
/** Fails, instead of waiting for ever, when nothing else would end the wait. */
async function inTime(promise, what) {
  let patience;
  const late = new Promise((_, failed) => (patience = setTimeout(() => failed(Error(what)), 10_000)));
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(patience);
  }
}
// The text of a 429 says whether the limit lasts. Once it does, no turn goes on.
async function limits() {
  const refused = 'HOSTED_OPENAI_RESPONSE_REFUSED';
  // A turn waits for its model, another for its token, while a third meets the limit, at either request.
  const met = async (index, code, message, seconds = 30) => {
    logged.length = 0;
    const env = environment('generate-openai', 'plan');
    let interrupted = false;
    let exchanging;
    const slow = slowReply(429, limitText(code), () => {
      assert.ok(!interrupted && !exchanging.aborted, 'nothing is cut before the reason is read');
    });
    const { transport, calls } = server(env, { [index === 2 ? 'countLimit' : 'limit']: slow.reply });
    const waiting = Promise.withResolvers();
    const token = Promise.withResolvers();
    const asked = Promise.withResolvers();
    let tokens = 0;
    const host = openaiHost(env, async (url, init) => {
      const { model } = url.startsWith(api) ? sentBody(init) : {};
      if (model === build && url === urls[2])
        return Response.json({ object: 'response.input_tokens', input_tokens: 3 });
      if (model === build) {
        waiting.resolve();
        return new Promise((_, failed) =>
          init.signal.addEventListener('abort', () => {
            interrupted = true;
            failed(init.signal.reason);
          }),
        );
      }
      const response = await transport(url, init);
      if (url === exchange && ++tokens === 3) {
        exchanging = init.signal;
        asked.resolve();
        await token.promise;
      }
      return response;
    });
    const ends = (turn) => assert.rejects(turn, { message });
    const served = ends(host.answer(build, 'waits for its model', 30));
    await waiting.promise;
    const late = ends(host.answer(review, 'waits for its token', 30));
    await asked.promise;
    const first = ends(host.answer(review, 'meets the limit', seconds));
    await slow.started;
    const before = [...calls];
    // Nothing more ever comes: the time limit of the turn that met the limit ends the wait.
    if (seconds === 30) slow.finish();
    await inTime(first, 'the end of the turn that met the limit');
    assert.equal(await host.ready(review), false);
    assert.ok(interrupted && exchanging.aborted);
    token.resolve();
    const next = ends(host.answer(review, 'comes after', 30));
    const batch = host.reserveBatch([{ model: review, prompt: 'comes after' }], 30);
    const panel = assert.rejects(batch, {
      message: message === refused ? 'HOSTED_OPENAI_BUDGET' : message,
    });
    await inTime(Promise.all([served, late, next, panel]), 'the end of a limited turn');
    assert.deepEqual(calls, before);
    assert.deepEqual(logged, message === refused ? [] : [message]);
  };
  for (const index of [2, 3]) {
    await met(index, 'credit_balance_exhausted', 'HOSTED_OPENAI_CREDIT_EXHAUSTED');
    await met(index, 'project_spend_limit_exceeded', 'HOSTED_OPENAI_LIMIT_REACHED');
    await met(index, 'credit_balance_exhausted', refused, 1);
  }
  // The reason is read under the byte bound of the relay. Past it, nothing says that the limit lasts.
  const { maxBodyBytes } = JSON.parse(readFileSync('packages/sandbox/spec.json', 'utf8')).authProxy.policy;
  const text = Buffer.from(limitText('credit_balance_exhausted'));
  const space = Buffer.alloc(maxBodyBytes / 2, ' ');
  for (const more of [0, 1]) {
    const options = {
      limit() {
        options.limit = undefined;
        const chunks = [text, space, space.subarray(text.length), space.subarray(0, more)];
        return new Response(ReadableStream.from(chunks), { status: 429 });
      },
    };
    const env = environment();
    const turn = openaiHost(env, server(env, options).transport).answer(build, 'p', 30);
    if (more) assert.equal((await turn).text, 'A message');
    else await assert.rejects(turn, { message: 'HOSTED_OPENAI_CREDIT_EXHAUSTED' });
  }
}
// Any other refused reply is judged at its status as well, those of the two identity endpoints included.
async function refusedReplies() {
  for (const [index, status] of [
    [0, 403],
    [1, 403],
    [2, 400],
  ]) {
    const env = environment('generate-openai', 'plan');
    const { transport, calls } = server(env);
    const slow = slowReply(status, limitText('credit_balance_exhausted'));
    const host = openaiHost(env, async (url, init) => {
      const response = await transport(url, init);
      return url === urls[index] ? slow.reply(init) : response;
    });
    const refused = { message: 'HOSTED_OPENAI_RESPONSE_REFUSED' };
    await inTime(assert.rejects(host.answer(build, 'p', 30), refused), 'the refusal of ' + index);
    await inTime(slow.cancelled.promise, 'the end of the connection of ' + index);
    assert.equal(await host.ready(build), false);
    assert.deepEqual(calls, [0, 1, 2].slice(0, index + 1));
  }
}
// What an earlier process of the job left is read again in full before the host asks for anything.
async function journals() {
  const reserved = (request, change) => ({ request, counted: 3, ...change });
  const answered = (request, id, change) => ({
    request,
    id,
    model: review,
    inputTokens: 3,
    outputTokens: 2,
    ...change,
  });
  mkdirSync(join(root, 'state', 'openai'), { mode: 0o700 });
  const reopen = (content) => {
    const env = environment('qualify', 'specimens');
    const name = env.GITHUB_RUN_ID + '-1-qualify.jsonl';
    const text = Array.isArray(content) ? content.map((row) => JSON.stringify(row) + '\n').join('') : content;
    writeFileSync(join(root, 'state', 'openai', name), text, { mode: 0o600 });
    const { transport, calls } = server(env, { id: 'resp_b' });
    return { calls, open: () => openaiHost(env, transport) };
  };
  // The answers of a panel come in any order.
  const panel = [reserved(1), reserved(2), answered(2, 'resp_b'), answered(1, 'resp_a')];
  // A session that ended before its answer: what that request used is unknown, and the row says so.
  const closed = (request, change) => ({ request, ...unanswered, ...change });
  const cut = [reserved(1), closed(1), reserved(2), answered(2, 'resp_a')];
  // An answer its turn could not use: what it used is known.
  const unusable = (request, change) => ({
    request,
    unusable: 'incomplete',
    inputTokens: 3,
    outputTokens: 0,
    ...change,
  });
  const failed = [reserved(1), unusable(1), reserved(2), unusable(2, { unusable: 'failed' })];
  // The input that was billed can be less than the count, or more.
  const billed = [1, 4].map((inputTokens) => [reserved(1), answered(1, 'resp_a', { inputTokens })]);
  for (const rows of [[], ...billed, panel, cut, failed]) {
    const { open } = reopen(rows);
    assert.equal(await open().ready(review), true);
  }
  // An answer already in the journal is refused in the next process too.
  await assert.rejects(reopen(panel).open().answer(review, 'p', 30), {
    message: 'HOSTED_OPENAI_RESPONSE_REFUSED',
  });
  const whole = panel.map((row) => JSON.stringify(row)).join('\n');
  const wrongReservations = [
    ...[0, -1, 1.5, '3', null].map((counted) => reserved(1, { counted })),
    ...[0, 2, '1', null, undefined].map((request) => reserved(request)),
    reserved(1, { note: 'x' }),
    { ...reserved(1), ...answered(1, 'resp_a') },
  ];
  const wrongAnswers = [
    ...[undefined, '', null, 7].map((id) => answered(1, id)),
    ...[2, 0, '1', undefined].map((request) => answered(request, 'resp_a')),
    ...[0, null, undefined].map((inputTokens) => answered(1, 'resp_a', { inputTokens })),
    ...[0, null, undefined].map((outputTokens) => answered(1, 'resp_a', { outputTokens })),
    ...['other', undefined].map((model) => answered(1, 'resp_a', { model })),
    answered(1, 'resp_a', { note: 'x' }),
  ];
  for (const content of [
    ...wrongReservations.map((row) => [row, answered(1, 'resp_a')]),
    ...wrongAnswers.map((row) => [reserved(1), row]),
    [reserved(1)],
    [answered(1, 'resp_a')],
    [answered(1, 'resp_a'), reserved(1)],
    [reserved(1), answered(1, 'resp_a'), answered(1, 'resp_a')],
    [reserved(1), answered(1, 'resp_a'), answered(1, 'resp_b')],
    [reserved(1), reserved(1), answered(1, 'resp_a'), answered(1, 'resp_b')],
    [reserved(1), reserved(3), answered(1, 'resp_a'), answered(3, 'resp_b')],
    [reserved(1), reserved(2), answered(1, 'resp_a'), answered(2, 'resp_a')],
    [reserved(1), reserved(2), answered(1, 'resp_a'), answered(1, 'resp_b')],
    [closed(1)],
    [reserved(1), closed(2)],
    [reserved(1), closed(1), closed(1)],
    [reserved(1), closed(1), answered(1, 'resp_a')],
    [reserved(1), answered(1, 'resp_a'), closed(1)],
    [reserved(1), closed(1, { unanswered: 'none' })],
    [reserved(1), closed(1, { id: 'resp_a' })],
    [unusable(1)],
    [reserved(1), unusable(1), closed(1)],
    [reserved(1), unusable(1), answered(1, 'resp_a')],
    ...[{ unusable: 'other' }, { inputTokens: null }, { outputTokens: -1 }, { id: 'resp_a' }].map(
      (change) => [reserved(1), unusable(1, change)],
    ),
    [...panel, null],
    [...panel, []],
    [...panel, 'text'],
    // Cut while it was written, even just before the end of its last line.
    whole,
    whole + '\n{"request":3,"cou',
    whole + '\n{"request":3,"cou\n',
    whole + '\n\n',
    '\n',
  ]) {
    const { calls, open } = reopen(content);
    assert.throws(open, { message: 'HOSTED_OPENAI_USAGE_INVALID' }, JSON.stringify(content));
    assert.deepEqual(calls, []);
  }
}
// The relay refuses an oversized request too, but only once the panel is reserved and others are sent.
async function oversizedPanel() {
  const spec = JSON.parse(readFileSync('packages/sandbox/spec.json', 'utf8'));
  const limit = spec.authProxy.policy.maxBodyBytes;
  const panel = async (prompts) => {
    const env = environment('generate-openai', 'plan');
    const { calls, counted, transport } = server(env);
    const reserved = openaiHost(env, transport).reserveBatch(
      prompts.map((prompt) => ({ model: review, prompt })),
      30,
    );
    return { calls, counted, reserved };
  };
  const small = await panel(['']);
  await small.reserved;
  const room = limit - responsesBody(textFields(review, small.counted[0].instructions, '')).length;
  const full = await panel(['x'.repeat(room)]);
  assert.equal((await full.reserved).length, 1);
  assert.deepEqual(full.calls, [0, 1, 2]);
  const over = await panel(['x'.repeat(room + 1)]);
  await assert.rejects(over.reserved, { message: 'HOSTED_OPENAI_BUDGET' });
  assert.deepEqual(over.calls, []);
}
async function budget() {
  for (const change of [
    { paidFallback: true },
    { funding: 'postpaid' },
    { serviceAccountId: 'other' },
    { identityProviderId: 'other' },
    { expiresAt: now - 1 },
    // No ceiling chosen by hand is part of the declaration any more.
    { maxRequests: 4 },
    { maxTotalTokens: 500 },
    { maxOutputTokens: 50 },
    // Nor an identifier that the service account already carries.
    { organizationId: 'org_test' },
    { projectId: 'proj_test' },
    { extra: 'other' },
  ]) {
    const env = environment('generate-openai', 'spec', change);
    assert.equal(openaiEnabled(env), false);
    const { calls, transport } = server(env);
    assert.throws(() => openaiHost(env, transport), { message: 'HOSTED_OPENAI_GRANT_REFUSED' });
    scrubbed(env);
    assert.deepEqual(calls, []);
  }
  for (const id of malformedIdentifiers) {
    const declared = { serviceAccountId: id };
    const env = environment('generate-openai', 'spec', declared, { AOS_OPENAI_SERVICE_ACCOUNT_ID: id });
    assert.equal(openaiEnabled(env), false);
  }
  const lasting = environment();
  const clock = Date.now;
  for (const [left, enabled] of [
    [1, true],
    [0, false],
  ]) {
    Date.now = () => grant.expiresAt * 1000 - left;
    assert.equal(openaiEnabled(lasting), enabled);
    Date.now = clock;
  }
  const duplicate = environment();
  duplicate.AOS_OPENAI_GRANT = duplicate.AOS_OPENAI_GRANT.replace('{', '{"paidFallback":true,');
  assert.equal(openaiEnabled(duplicate), false);
  const env = environment('generate-openai', 'plan');
  const restart = { ...env };
  assert.ok(openaiEnabled(env));
  const { transport, calls, counted: inputs } = server(env);
  const host = openaiHost(env, transport);
  scrubbed(env);
  assert.equal(await host.ready('other'), false);
  assert.equal(await host.ready(build), true);
  const answer = await host.answer(build, 'Only the host can read this prompt', 30, 'high');
  assert.equal(answer.text, 'A message');
  // Free text under the launcher's own rules: the JSON format belongs to a Build and its review.
  assert.equal('text' in inputs[0], false);
  const { launcherPromptFile } = JSON.parse(readFileSync('packages/sandbox/spec.json', 'utf8'));
  assert.equal(inputs[0].instructions, readFileSync(join('packages/sandbox', launcherPromptFile), 'utf8'));
  assert.deepEqual(answer.receipt, {
    model: build,
    terminal: 'completed',
    request: 1,
    inputTokens: 3,
    outputTokens: 2,
  });
  assert.equal(await host.ready(review), true);
  assert.equal(await openaiHost(restart, transport).ready(build), true);
  assert.deepEqual(calls, [0, 1, 2, 0, 1, 3]);
  const journal = readFileSync(
    join(root, 'state', 'openai', env.GITHUB_RUN_ID + '-1-generate-openai.jsonl'),
    'utf8',
  );
  assert.deepEqual(
    journal
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l)),
    [
      { request: 1, counted: 3 },
      { request: 1, id: 'resp_1', model: build, inputTokens: 3, outputTokens: 2 },
    ],
  );
  // The declaration can expire while the input is counted.
  const late = environment('generate-openai', 'plan');
  const counted = server(late);
  const expiring = async (url, init) => {
    const response = await counted.transport(url, init);
    if (url === urls[2]) Date.now = () => grant.expiresAt * 1000;
    return response;
  };
  try {
    await assert.rejects(openaiHost(late, expiring).answer(build, 'p', 30), {
      message: 'HOSTED_OPENAI_BUDGET',
    });
  } finally {
    Date.now = clock;
  }
  assert.deepEqual(counted.calls, [0, 1, 2]);
  // Far beyond any figure the declaration used to hold.
  const large = environment();
  const usage = { input_tokens: 900_000, output_tokens: 128_000, total_tokens: 1_028_000 };
  const big = await openaiHost(large, server(large, { count: 900_000, usage }).transport).answer(
    build,
    'p',
    30,
  );
  assert.deepEqual([big.receipt.inputTokens, big.receipt.outputTokens], [900_000, 128_000]);
  const many = environment();
  const row = server(many);
  const host20 = openaiHost(many, row.transport);
  for (let i = 0; i < 20; i++) await host20.answer(build, 'p' + i, 30);
  assert.equal(row.answers.length, 20);
  const numbers = readFileSync(
    join(root, 'state', 'openai', many.GITHUB_RUN_ID + '-1-generate-openai.jsonl'),
    'utf8',
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).request);
  assert.deepEqual(
    numbers,
    row.answers.flatMap((_, i) => [i + 1, i + 1]),
  );
  // Two answers under one identifier are one answer read twice.
  const same = environment();
  const repeated = openaiHost(same, server(same, { id: 'resp_same' }).transport);
  await repeated.answer(build, 'a', 30);
  await assert.rejects(repeated.answer(build, 'b', 30), { message: 'HOSTED_OPENAI_RESPONSE_REFUSED' });
  assert.deepEqual(logged, []);
  for (const opts of [
    { limit: exhausted },
    { countLimit: exhausted },
    { limit: capped },
    { model: 'gpt-6.9-other', line: 'HOSTED_OPENAI_MODEL_MISMATCH=gpt-6.9-other' },
    { model: 'Bearer ' + accessToken, line: 'HOSTED_OPENAI_MODEL_MISMATCH' },
    { usage: { output_tokens: 0, total_tokens: 3 }, open: true },
    { id: 'invalid', closed: { unusable: 'completed', inputTokens: 3, outputTokens: 2 } },
    { usage: { total_tokens: 12 } },
  ]) {
    const env = environment();
    const restarted = { ...env };
    const { transport, calls } = server(env, opts);
    const host = openaiHost(env, transport);
    const limit = opts.limit ?? opts.countLimit;
    const named = limit === exhausted ? 'HOSTED_OPENAI_CREDIT_EXHAUSTED' : 'HOSTED_OPENAI_LIMIT_REACHED';
    const message = limit ? named : (opts.line?.split('=')[0] ?? 'HOSTED_OPENAI_RESPONSE_REFUSED');
    logged.length = 0;
    await assert.rejects(host.answer(build, 'p', 30), { message });
    assert.equal(await host.ready(build), false);
    await assert.rejects(host.answer(review, 'q', 30), {
      message: limit ? named : 'HOSTED_OPENAI_RESPONSE_REFUSED',
    });
    // One line, and no second request of any kind.
    assert.deepEqual(logged, limit ? [named] : opts.line ? [opts.line] : []);
    assert.deepEqual(calls, opts.countLimit ? [0, 1, 2] : [0, 1, 2, 0, 1, 3]);
    // What was reserved is closed: the next process of the job reads a journal that says what is known.
    // One the host could not write leaves it open, and nothing more is asked.
    const next = () => openaiHost(restarted, transport);
    if (opts.open) assert.throws(next, { message: 'HOSTED_OPENAI_USAGE_INVALID' });
    else assert.equal(await next().ready(build), true);
    if (!opts.open && !opts.countLimit)
      assert.deepEqual(journalOf(env).slice(1), [{ request: 1, ...(opts.closed ?? unanswered) }]);
  }
  const slot = environment('qualify', 'specimens');
  const next = { ...slot };
  const replay = server(slot);
  await openaiHost(slot, replay.transport).answer(build, 'a', 30);
  const second = server(next);
  await assert.rejects(openaiHost(next, second.transport).answer(review, 'b', 30), {
    message: 'HOSTED_OPENAI_RESPONSE_REFUSED',
  });
}
await {
  identity,
  silence,
  diagnostics,
  authority,
  scopes,
  scopedJobs,
  lifetimes,
  replies,
  budget,
  panels,
  heldPanel,
  singleUse,
  oversizedPanel,
  deadlines,
  limits,
  refusedReplies,
  journals,
}[trial]();
assert.deepEqual(strays, []);
console.log(trial);
