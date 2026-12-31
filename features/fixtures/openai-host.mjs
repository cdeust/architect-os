// Use only in-memory endpoints. No credential, credential file or external request is needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { createServer, request as local } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { mock } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { openaiEnabled, openaiHost } from '../../scripts/openai-host.mjs';
import { identityRefusalStage, workloadIdentity } from '../../scripts/openai-wif.mjs';
import { qualifyOpenAI } from '../../scripts/qualify-openai.mjs';
import {
  approvedSourceFiles,
  directClient,
  responsesAgent,
  specimenAgent,
} from '../../scripts/openai-agent.mjs';
import { textRequest } from '../../packages/sandbox/dist/src/responses-text.js';
import { readChange } from '../../packages/sandbox/dist/src/tree-fingerprint.js';
import { driveSpec } from '../../tools/define/dist/src/application/drive-spec.js';
import { openaiGrantSessions } from '../../tools/define/dist/src/infrastructure/openai-sessions.js';
import { providerSessions } from '../../tools/define/dist/src/infrastructure/provider-sessions.js';
import { codexModels, specHostJournal, specPlanningConfig } from '@architect-os/contracts';

const [, , trial, root] = process.argv;
mkdirSync(join(root, 'state'), { mode: 0o700 });
const now = Math.floor(Date.now() / 1000);
const [build, review] = codexModels;
const repo = 'cdeust/architect-os';
const ref = 'refs/heads/main';
const api = 'https://api.openai.com/v1';
const jobToken = 'fixture-job';
const accessToken = 'fixture-access';
const oidc = 'https://objects.actions.githubusercontent.com/identity?api-version=fixture';
const exchange = 'https://auth.openai.com/oauth/token';
const urls = [
  oidc + '&audience=' + encodeURIComponent(api),
  exchange,
  api + '/responses/input_tokens',
  api + '/responses',
];
const grant = {
  version: 1,
  funding: 'pro-200-grant-only',
  paidFallback: false,
  expiresAt: now + 3600,
  identityProviderId: 'idp_test',
  serviceAccountId: 'svc_test',
};
// The host prints the name of a limit of OpenAI, never its text, and that of a model it did not ask for.
const logged = [];
const strays = [];
console.error = (...line) => {
  logged.push(...line);
  const known = /^HOSTED_OPENAI_(?:CREDIT_EXHAUSTED|LIMIT_REACHED|MODEL_MISMATCH(?:=[a-z0-9.-]+)?)$/;
  strays.push(...line.filter((text) => !known.test(text)));
};
let run = 0;
function environment(job = 'generate-openai', stage = 'spec', declared = {}, changes = {}) {
  const dispatched = job === 'qualify';
  return {
    ARCHITECT_OS_RUNTIME_ROOT: root,
    RUNNER_TEMP: root,
    GITHUB_RUN_ID: String(++run),
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_ACTIONS: 'true',
    RUNNER_ENVIRONMENT: 'github-hosted',
    GITHUB_ACTOR: 'cdeust',
    GITHUB_TRIGGERING_ACTOR: 'cdeust',
    GITHUB_JOB: job,
    GITHUB_REPOSITORY: repo,
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_REF: ref,
    GITHUB_WORKFLOW_REF:
      repo + '/.github/workflows/' + (dispatched ? 'openai-qualification' : 'loop-stage') + '.yml@' + ref,
    GITHUB_EVENT_NAME: dispatched ? 'workflow_dispatch' : 'workflow_run',
    ACTIONS_ID_TOKEN_REQUEST_URL: oidc,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: jobToken,
    ...(dispatched
      ? { AOS_OPENAI_MODE: stage }
      : { AOS_STAGE_PROVIDER: 'openai', STAGE: stage, STAGE_ATTEMPT: '1' }),
    AOS_OPENAI_IDENTITY_PROVIDER_ID: grant.identityProviderId,
    AOS_OPENAI_SERVICE_ACCOUNT_ID: grant.serviceAccountId,
    AOS_OPENAI_GRANT: JSON.stringify({ ...grant, ...declared }),
    ...changes,
  };
}
function server(env, options = {}) {
  const calls = [];
  const answers = [];
  const counted = [];
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    aud: api,
    repository: repo,
    ref,
    workflow_ref: env.GITHUB_WORKFLOW_REF,
    runner_environment: 'github-hosted',
    environment: 'openai-bot',
    event_name: env.GITHUB_EVENT_NAME,
    sha: env.GITHUB_SHA,
    run_id: env.GITHUB_RUN_ID,
    run_attempt: env.GITHUB_RUN_ATTEMPT,
    exp: now + 300,
    ...options.claims,
  };
  const jwt = 'fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.fixture';
  const transport = async (url, init) => {
    const index = urls.indexOf(url);
    calls.push(index);
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.ok(init.signal instanceof AbortSignal);
    init.signal.throwIfAborted();
    const headers = new Headers(init.headers);
    if (index === 0) {
      assert.equal(init.method, 'GET');
      assert.equal(headers.get('authorization'), 'Bearer ' + jobToken);
      assert.equal(headers.get('accept'), 'application/json');
      return Response.json({ value: jwt });
    }
    assert.equal(init.method, 'POST');
    assert.equal(headers.get('content-type'), 'application/json');
    const body = JSON.parse(init.body);
    if (index === 1) {
      assert.equal(headers.has('authorization'), false);
      assert.equal(headers.get('accept'), 'application/json');
      assert.deepEqual(body, {
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
        subject_token: jwt,
        identity_provider_id: grant.identityProviderId,
        service_account_id: grant.serviceAccountId,
      });
      return Response.json({
        token_type: 'Bearer',
        issued_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'api.model.request',
        access_token: accessToken,
        expires_in: 240,
        expires_at: now + 240,
        ...options.exchange,
      });
    }
    assert.equal(headers.get('authorization'), 'Bearer ' + accessToken);
    // The service account belongs to one project: the token alone says who asks and who pays.
    for (const name of headers.keys()) assert.ok(!name.startsWith('openai-'), name);
    assert.deepEqual(body.tools, []);
    for (const value of [jobToken, accessToken, jwt]) assert.ok(!init.body.includes(value));
    if (index === 2) {
      assert.equal(headers.get('accept'), 'application/json');
      counted.push(body);
      if (options.countLimit) return options.countLimit(init);
      return Response.json({ object: 'response.input_tokens', input_tokens: options.count ?? 3 });
    }
    assert.equal(index, 3);
    const { store, stream, service_tier, ...input } = body;
    assert.deepEqual(
      { store, stream, service_tier },
      { store: false, stream: true, service_tier: 'default' },
    );
    // What was counted is all that is sent: no ceiling is added, the capacity of the model is the only one.
    assert.ok(counted.some((earlier) => isDeepStrictEqual(earlier, input)));
    if (options.limit) return options.limit(init);
    answers.push(body);
    const text = options.answer?.(body) ?? 'A message';
    const response = {
      id: options.id ?? 'resp_' + answers.length,
      model: options.model ?? body.model,
      status: 'completed',
      usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5, ...options.usage },
      output: [
        { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] },
      ],
    };
    return new Response(
      'event: response.completed\ndata: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    );
  };
  return { calls, transport, answers, counted };
}
function scrubbed(env) {
  assert.ok(!('ACTIONS_ID_TOKEN_REQUEST_URL' in env));
  assert.ok(!('ACTIONS_ID_TOKEN_REQUEST_TOKEN' in env));
}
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
    // The stop that follows a 429 leaves this client the time to read the reason of that 429.
    options.limit = exhausted;
    await assert.rejects(host.answer(build, 'q', 30), { message: 'HOSTED_OPENAI_CREDIT_EXHAUSTED' });
  } finally {
    stand.close();
  }
  assert.deepEqual(calls, [0, 1, 2, 3, 0, 1, 2, 3]);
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
const exhausted = () =>
  Response.json({ error: { message: accessToken, code: 'credit_balance_exhausted' } }, { status: 429 });
const throttled = () =>
  Response.json({ error: { message: accessToken, code: 'rate_limit_exceeded' } }, { status: 429 });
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
  assert.deepEqual(limited.rows, reserved);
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
  const execution = (model) => (host) =>
    host.execute({ model, effort: 'high', limitSeconds: 30 }, 'Instructions', 'Step input');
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
        assert.deepEqual(calls, [0, 1, 2, 3]);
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
    return { calls, turn: turns[0] };
  };
  const refused = { message: 'HOSTED_OPENAI_RESPONSE_REFUSED' };
  const clock = Date.now;
  for (const [left, sent] of [
    [1, true],
    [0, false],
  ]) {
    const { calls, turn } = await held();
    Date.now = () => grant.expiresAt * 1000 - left;
    try {
      if (sent) assert.equal((await turn()).text, 'A message');
      else await assert.rejects(turn(), refused);
    } finally {
      Date.now = clock;
    }
    assert.deepEqual(calls, sent ? [0, 1, 2, 3] : [0, 1, 2]);
  }
  // Its answer is held to its own count.
  await assert.rejects((await held({ count: 2 })).turn(), refused);
}
// One reservation pays for one request, however often and whenever its turn is called.
async function singleUse() {
  const again = { message: 'HOSTED_OPENAI_BUDGET' };
  for (const limit of [undefined, throttled]) {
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
    if (limit) continue;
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
    const { transport } = server(env, { limit: throttled });
    const sent = Promise.withResolvers();
    let interrupted = false;
    const host = openaiHost(env, async (url, init) => {
      if (url !== urls[3] || JSON.parse(init.body).model !== build) return transport(url, init);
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
  return { reply, finish, lose: () => body.error(Error()), started: started.promise, cancelled };
}
const limitText = (code) => JSON.stringify({ error: { message: accessToken, code } });
const named = {
  credit_balance_exhausted: 'HOSTED_OPENAI_CREDIT_EXHAUSTED',
  rate_limit_exceeded: 'HOSTED_OPENAI_LIMIT_REACHED',
};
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
// The status of a 429 is enough to stop the host. Its text only names the reason, whenever it comes.
async function limits() {
  // A turn waits for its model, another for its token, while a third meets the limit, at either request.
  const met = async (index, code, end, seconds = 30) => {
    logged.length = 0;
    const env = environment('generate-openai', 'plan');
    let interrupted = false;
    let exchanging;
    const slow = slowReply(429, limitText(code), () => {
      assert.ok(interrupted, 'the turn that waits for its model, before the text is read');
      assert.ok(exchanging.aborted, 'the turn that waits for its token, before the text is read');
    });
    const { transport, calls } = server(env, { [index === 2 ? 'countLimit' : 'limit']: slow.reply });
    const waiting = Promise.withResolvers();
    const token = Promise.withResolvers();
    const asked = Promise.withResolvers();
    let tokens = 0;
    const host = openaiHost(env, async (url, init) => {
      const { model } = url.startsWith(api) ? JSON.parse(init.body) : {};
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
      if (url === exchange && ++tokens === 2) {
        exchanging = init.signal;
        asked.resolve();
        await token.promise;
      }
      return response;
    });
    const message = end === 'finish' ? named[code] : 'HOSTED_OPENAI_LIMIT_REACHED';
    const refused = (turn) => assert.rejects(turn, { message });
    const served = refused(host.answer(build, 'waits for its model', 30));
    await waiting.promise;
    const late = refused(host.answer(review, 'waits for its token', 30));
    await asked.promise;
    const first = refused(host.answer(review, 'meets the limit', seconds));
    await slow.started;
    assert.equal(await host.ready(review), false);
    const before = [...calls];
    token.resolve();
    const next = refused(host.answer(review, 'comes after', 30));
    const panel = refused(host.reserveBatch([{ model: review, prompt: 'comes after' }], 30));
    await new Promise(setImmediate);
    if (end) slow[end]();
    await inTime(Promise.all([served, late, first, next, panel]), 'the end of a limited turn');
    assert.deepEqual(calls, before);
    assert.deepEqual(logged, [message]);
  };
  for (const index of [2, 3]) {
    for (const code of Object.keys(named)) await met(index, code, 'finish');
    await met(index, 'credit_balance_exhausted', 'lose');
    // Nothing more ever comes: the time limit of the turn that met the limit ends the wait.
    await met(index, 'credit_balance_exhausted', undefined, 1);
  }
  // The reason is read under the byte bound of the relay.
  const { maxBodyBytes } = JSON.parse(readFileSync('packages/sandbox/spec.json', 'utf8')).authProxy.policy;
  const text = Buffer.from(limitText('credit_balance_exhausted'));
  const space = Buffer.alloc(maxBodyBytes / 2, ' ');
  for (const [more, message] of [
    [0, 'HOSTED_OPENAI_CREDIT_EXHAUSTED'],
    [1, 'HOSTED_OPENAI_LIMIT_REACHED'],
  ]) {
    const chunks = [text, space, space.subarray(text.length), space.subarray(0, more)];
    const limit = () => new Response(ReadableStream.from(chunks), { status: 429 });
    const env = environment();
    await assert.rejects(openaiHost(env, server(env, { limit }).transport).answer(build, 'p', 30), {
      message,
    });
  }
}
// Any other refused reply is judged at its status as well, those of the two identity endpoints included.
async function refusedReplies() {
  for (const [index, status] of [
    [0, 429],
    [1, 429],
    [2, 503],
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
  for (const rows of [[], [reserved(1), answered(1, 'resp_a', { inputTokens: 1 })], panel]) {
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
    ...[4, 0, null, undefined].map((inputTokens) => answered(1, 'resp_a', { inputTokens })),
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
  const room = limit - textRequest(review, small.counted[0].instructions, '').length;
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
  const [rule, ...rest] = inputs[0].instructions
    .split(readFileSync(join('packages/sandbox', launcherPromptFile), 'utf8') + '\n\n')
    .reverse();
  assert.deepEqual(rest, ['']);
  assert.match(
    rule,
    /^When drafting or reviewing a Plan, list every .* path to edit in the proposal files field\./,
  );
  assert.deepEqual(answer.receipt, {
    model: build,
    terminal: 'completed',
    request: 1,
    inputTokens: 3,
    outputTokens: 2,
  });
  assert.equal(await host.ready(review), true);
  assert.equal(await openaiHost(restart, transport).ready(build), true);
  assert.deepEqual(calls, [0, 1, 2, 3]);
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
    { limit: throttled },
    { limit: () => new Response(accessToken, { status: 429 }) },
    { limit: () => Response.json(null, { status: 429 }) },
    { limit: () => Response.json({}, { status: 429 }) },
    { model: 'gpt-6.9-other', line: 'HOSTED_OPENAI_MODEL_MISMATCH=gpt-6.9-other' },
    { model: 'Bearer ' + accessToken, line: 'HOSTED_OPENAI_MODEL_MISMATCH' },
    { count: 2 },
    { usage: { output_tokens: 0, total_tokens: 3 } },
    { id: 'invalid' },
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
    assert.deepEqual(calls, opts.countLimit ? [0, 1, 2] : [0, 1, 2, 3]);
    // Nothing was reserved if the count itself met the limit.
    if (!opts.countLimit)
      assert.throws(() => openaiHost(restarted, transport), { message: 'HOSTED_OPENAI_USAGE_INVALID' });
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
const worktree = join(root, 'repo');
const path = 'packages/sandbox/src/example.ts';
const extra = 'packages/sandbox/src/extra.ts';
const source = 'export const original = 1;\n// original\n';
const after = 'export const revised = 1;\n// original\n';
const proposal = {
  report: 'Added a file and renamed a constant.',
  edits: [
    { path, before: 'const original', after: 'const revised' },
    { path: extra, before: '', after: 'export {};\n' },
  ],
};
const verdict = { verdict: 'accept', findings: [], not_checked: [], criteria: [], claims: [] };
function git(...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd: worktree, encoding: 'utf8', env: machineIndependentGitEnvironment() },
  ).trim();
}
function repository(link = false) {
  mkdirSync(join(worktree, 'packages/sandbox/src'), { recursive: true });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(worktree, 'CLAUDE.md'), 'Fixture instructions');
  writeFileSync(join(worktree, path), source);
  if (link) symlinkSync('example.ts', join(worktree, 'packages/sandbox/src/link.ts'));
  git('add', '.');
  git('commit', '-qm', 'Reviewed inputs');
}
function scope(files = [path, extra]) {
  return { origin: git('rev-parse', 'HEAD'), files };
}
function request(model, onOutput = () => {}) {
  return {
    worktree,
    brief: 'Read ' + path + ' and add ' + extra,
    config: { provider: 'openai', model, effort: 'high', limitSeconds: 30 },
    maxBytes: 100000,
    systemPrompt: 'Trusted task',
    reviewSchema: 'Fixture schema',
    onOutput,
  };
}
async function edits() {
  repository();
  const env = environment('build-openai', 'build');
  const { transport, answers } = server(env, {
    answer: (body) => JSON.stringify(body.model === build ? proposal : verdict),
  });
  const approved = scope();
  const agent = responsesAgent(openaiHost(env, transport), approved);
  assert.ok(await agent.ready(request(build).config));
  const lines = [];
  const capture = (line) => lines.push(JSON.parse(line.toString('utf8')));
  const built = await agent.build(request(build, capture));
  assert.equal(readFileSync(join(worktree, path), 'utf8'), after);
  assert.equal(readFileSync(join(worktree, extra), 'utf8'), 'export {};\n');
  assert.equal(git('diff', '--name-only'), path);
  const checked = await agent.review(request(review, capture), readChange(worktree, approved.origin));
  assert.equal(built.measure.report, proposal.report);
  assert.deepEqual(checked.measure.structuredOutput, verdict);
  assert.equal(lines.length, 2);
  assert.equal(answers.length, 2);
  for (const [index, result] of [built, checked].entries()) {
    assert.equal(result.provider, 'openai');
    assert.equal(result.billing, 'api-grant');
    assert.equal(result.backend, 'responses');
    assert.equal(result.sessionId, 'resp_' + (index + 1));
    assert.deepEqual(result.client, directClient());
    assert.deepEqual(result.receipts, [lines[index].receipt]);
    assert.ok(!JSON.stringify(lines[index]).includes(accessToken));
    const { instructions, text, input } = answers[index];
    assert.match(instructions, /Fixture instructions/);
    assert.deepEqual(text, { format: { type: 'json_object' } });
    const { files } = JSON.parse(input[0].content[0].text);
    const read = files.find((f) => f.path === path);
    assert.equal(read.before, source);
    assert.equal(read.after, index ? after : undefined);
  }
  assert.equal(git('rev-list', '--count', 'HEAD'), '1');
}
async function isolation() {
  repository(true);
  for (const edit of [
    { path: 'packages/sandbox/src/other.ts', before: '', after: 'unlisted' },
    { path: '.github/workflows/test.yml', before: '', after: 'unlisted' },
    { path: 'packages/../../outside.ts', before: '', after: 'unlisted' },
    { path, before: 'original', after: 'duplicate' },
    { path, before: '', after: 'append' },
    { path, before: source, after: '' },
    { path, before: source, after: source },
    { path, before: source, after: '\0' },
    { ...proposal.edits[0], command: 'forbidden' },
  ]) {
    const env = environment('build-openai', 'build');
    const { transport } = server(env, {
      answer: () => JSON.stringify({ ...proposal, edits: [proposal.edits[1], edit] }),
    });
    const agent = responsesAgent(openaiHost(env, transport), scope());
    const lines = [];
    const input = {
      ...request(build, (line) => lines.push(JSON.parse(line))),
      brief: 'Previous review requires changing ' + edit.path,
    };
    const rejected = await agent.build(input);
    assert.equal(rejected.exitCode, 1);
    assert.equal(rejected.measure.completed, true);
    assert.equal(rejected.measure.report, '');
    assert.equal(lines.length, 1);
    assert.equal(lines[0].invalid, true);
    assert.ok(!('report' in lines[0]));
    assert.deepEqual(rejected.receipts, [lines[0].receipt]);
    assert.equal(git('status', '--porcelain'), '');
    assert.ok(!existsSync(join(worktree, extra)));
  }
  const env = environment('build-openai', 'build');
  const { transport, calls } = server(env, { answer: () => JSON.stringify(proposal) });
  const host = openaiHost(env, transport);
  const agent = responsesAgent(host, scope());
  await assert.rejects(agent.review(request(review)), { message: 'BUILD_RESPONSES_REVIEW_REFUSED' });
  for (const files of [
    null,
    [],
    [path, path],
    [path, path.replace('example', 'Example')],
    ['.github/workflows/test.yml'],
    ['packages/../../outside.ts'],
    ['packages/.github/test.js'],
    ['packages/sandbox/specimens/fixture.ts'],
    ['tools/example/dist/entry.js'],
    ['packages/asset.bin'],
  ]) {
    assert.throws(() => approvedSourceFiles({ approvalView: { data: { files } } }), {
      message: 'PLAN_OPENAI_FILES_REQUIRED',
    });
    assert.throws(() => responsesAgent(host, scope(files)), { message: 'PLAN_OPENAI_FILES_REQUIRED' });
  }
  assert.throws(() => responsesAgent(host, { ...scope(), origin: 'HEAD' }), {
    message: 'BUILD_OPENAI_ORIGIN_INVALID',
  });
  const linked = responsesAgent(host, scope(['packages/sandbox/src/link.ts']));
  await assert.rejects(linked.build(request(build)), { message: 'BUILD_RESPONSES_EDIT_REFUSED' });
  assert.deepEqual(calls, []);
  await assert.rejects(
    agent.build(
      request(build, () => {
        throw Error('output refused');
      }),
    ),
    { message: 'BUILD_RESPONSES_EDIT_REFUSED' },
  );
  assert.equal(git('status', '--porcelain'), '');
  assert.deepEqual(calls, [0, 1, 2, 3]);
  const wrong = request(build);
  wrong.config.provider = 'anthropic';
  assert.equal(await agent.ready(wrong.config), false);
  await assert.rejects(agent.build(wrong), { message: 'BUILD_PROVIDER_CREDENTIAL_MISMATCH' });
}
async function relaunch() {
  repository();
  const origin = git('rev-parse', 'HEAD');
  const approved = [path, extra];
  const files = approvedSourceFiles({ approvalView: { data: { files: approved } } });
  approved.push('packages/sandbox/src/other.ts');
  assert.deepEqual(files, [path, extra]);
  assert.ok(Object.isFrozen(files));
  const env = environment('build-openai', 'build');
  const { transport, answers } = server(env, { answer: () => JSON.stringify(verdict) });
  const host = openaiHost(env, transport);
  const agent = responsesAgent(host, { origin, files });
  writeFileSync(join(worktree, path), after);
  const fixture = specimenAgent(host);
  assert.ok(await fixture.ready(request(review).config));
  await fixture.review(request(review), { origin, files: [path] });
  assert.equal(answers.length, 1);
  mkdirSync(join(worktree, 'steps/change'), { recursive: true });
  writeFileSync(join(worktree, 'steps/change/record.json'), '{}');
  git('add', '.');
  git('commit', '-qm', 'Refused first pass');
  writeFileSync(join(worktree, extra), 'export {};\n');
  const checked = readChange(worktree, origin);
  const refused = { message: 'BUILD_RESPONSES_REVIEW_REFUSED' };
  await assert.rejects(agent.review(request(review)), refused);
  await assert.rejects(agent.review(request(review), { ...checked, tree: 'a'.repeat(40) }), refused);
  await assert.rejects(
    agent.review(request(review), readChange(worktree, git('rev-parse', 'HEAD'))),
    refused,
  );
  assert.equal(answers.length, 1);
  await agent.review(request(review), checked);
  const packet = JSON.parse(answers[1].input[0].content[0].text);
  assert.deepEqual(packet.files, [
    { path, before: source, after },
    { path: extra, before: null, after: 'export {};\n' },
  ]);
  assert.deepEqual(packet.changed, [
    { status: 'M', path },
    { status: 'A', path: extra },
  ]);
  for (const target of ['steps/change/record.json', 'packages/sandbox/src/other.ts']) {
    writeFileSync(join(worktree, target), 'out of scope');
    await assert.rejects(agent.review(request(review), readChange(worktree, origin)), refused);
    if (target.startsWith('steps/')) git('restore', target);
  }
  assert.equal(answers.length, 2);
}

async function interruptions() {
  const { openaiTrace, nameTheStop } = await import('../../scripts/refused-build.mjs');
  repository();
  const { origin } = scope();
  const clock = Date.now;
  for (const kind of [
    'rate_limited',
    'credit_exhausted',
    'disconnect',
    'incomplete',
    'model_mismatch',
    'budget_refused',
  ]) {
    const env = environment('build-openai', 'build');
    const { transport, calls } = server(env, {
      limit: { rate_limited: throttled, credit_exhausted: exhausted }[kind],
      model: kind === 'model_mismatch' ? review : build,
      answer() {
        if (kind === 'disconnect') throw Error(accessToken);
        return jobToken;
      },
    });
    const host = openaiHost(env, async (url, init) => {
      const result = await transport(url, init);
      // The declaration expires while the input is counted.
      if (kind === 'budget_refused' && url === urls[2]) Date.now = () => grant.expiresAt * 1000;
      if (kind !== 'incomplete' || url !== api + '/responses') return result;
      return new Response((await result.text()).replaceAll('completed', 'incomplete'), {
        headers: result.headers,
      });
    });
    const output = join(root, kind);
    const trace = openaiTrace({ base: 'change', parent: origin }, output);
    const agent = responsesAgent(host, scope(), trace.record);
    const stream = [];
    await assert.rejects(agent.build(request(build, (chunk) => stream.push(chunk))), {
      message: 'BUILD_RESPONSES_EDIT_REFUSED',
    });
    Date.now = clock;
    assert.deepEqual(stream, []);
    assert.equal(await agent.ready(request(build).config), false);
    assert.deepEqual(calls, kind === 'budget_refused' ? [0, 1, 2] : [0, 1, 2, 3]);
    assert.equal(git('status', '--porcelain'), '');
    nameTheStop(output, 'BUILD_RESPONSES_EDIT_REFUSED');
    assert.deepEqual(JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8')), {
      step: 'change',
      start: origin,
      reason: 'BUILD_RESPONSES_EDIT_REFUSED',
      passes: [],
      openai: [
        {
          role: 'build',
          model: build,
          status: ['rate_limited', 'credit_exhausted', 'budget_refused', 'model_mismatch'].includes(kind)
            ? kind
            : 'interrupted',
          usage: kind === 'incomplete' ? { inputTokens: 3, outputTokens: 2 } : null,
        },
      ],
    });
    assert.throws(() => trace.record({ ...trace.turns[0], detail: accessToken }));
  }
}

// Use the production Step, its store, Git commit, pass_end table and refusal bundle.
// The fixture supplies the admitted subject, a plain target and a controlled check.
async function refusedStep() {
  const { PassThrough } = await import('node:stream');
  const { runStep, stepDependencies } = await import('@architect-os/sandbox/step-tool');
  const { stepRecordSchema, sha256 } = await import('@architect-os/sandbox/step-record');
  const { requireStepAdmission, parseStepAdmissionPayload } =
    await import('@architect-os/sandbox/step-admission');
  const { admittedFixture } = await import('../../packages/sandbox/features/steps/admission-fixture.ts');
  const { create } = await import('../../packages/sandbox/features/steps/bound-run.ts');
  const { stepsFolder } = await import('../../packages/sandbox/dist/src/steps-folder.js');
  const { gitPassRepository } = await import('../../packages/sandbox/dist/src/pass-repository.js');
  const { fingerprintTree, writeTreeFingerprint } =
    await import('../../packages/sandbox/dist/src/tree-fingerprint.js');
  const { outcomeOf, afterPass } = await import('../../packages/sandbox/dist/src/pass-end.js');
  const { runStepNext, stepNextDependencies } =
    await import('../../packages/sandbox/dist/src/step-next-tool.js');
  const { openaiTrace, publicPass, unservedSession, keepRefusedBuild } =
    await import('../../scripts/refused-build.mjs');
  const reviewing = trial === 'invalidReview';
  Object.assign(process.env, create(root, 'rOpenAI').env);
  repository();
  git('branch', '-m', 'step/change');
  const folder = join(root, 'intake', 'change');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'brief.md'), 'Build and review the change.');
  writeFileSync(
    join(folder, 'step.json'),
    JSON.stringify({
      build: request(build).config,
      checks: [{ name: 'unit', command: ['npm', 'test'], limitSeconds: 60 }],
      acceptance: ['AC-1'],
      acceptanceChecks: [{ id: 'AC-1', check: 'unit' }],
      reviews: [{ name: 'quality', ...request(review).config }],
    }),
  );
  const env = environment('build-openai', 'build');
  const replies = {
    answer: ({ model }) =>
      reviewing
        ? JSON.stringify(model === build ? proposal : { ...verdict, extra: accessToken })
        : 'invalid JSON ' + accessToken,
  };
  const { transport, answers, calls } = server(env, replies);
  const first = { base: 'change', parent: scope().origin, worktree };
  const output = join(root, 'refused-build');
  const trace = openaiTrace(first, output);
  const agent = responsesAgent(openaiHost(env, transport), scope(), trace.record);
  const stderr = new PassThrough();
  const deps = stepDependencies({
    argv: [process.execPath, 'step', folder],
    env: { ...process.env, INIT_CWD: worktree },
    stdout: new PassThrough(),
    stderr,
  });
  let checked;
  const code = await runStep({
    ...deps,
    root: () => worktree,
    steps: stepsFolder(() => worktree),
    repository: gitPassRepository(() => worktree),
    fingerprint: (write) => (write ? writeTreeFingerprint(worktree) : fingerprintTree(worktree)),
    change: (base) => readChange(worktree, base),
    readCommitted: () => () => undefined,
    readSource: () =>
      JSON.stringify({ version: 1, reflected: [], provenance: [], entries: [] }, null, 2) + '\n',
    deliveryDemands: () => ({ gate: 'none', ci: 'none' }),
    targetSkills: () => 'none',
    reviewPolicy: () => undefined,
    admit(subject) {
      const receipt = admittedFixture(subject);
      for (const proof of receipt.payload.specimens) {
        proof.native_backend = 'responses';
        delete proof.host_policy_sha256;
        proof.native_client_sha256 = agent.client.sha256;
      }
      receipt.approved_sha256 = sha256(JSON.stringify(parseStepAdmissionPayload(receipt.payload)));
      return requireStepAdmission(receipt, subject);
    },
    builder: agent,
    reviewNativeReady: agent.ready,
    reviewNative: agent.review,
    check: async (_command, _seconds, _inputs, change) => {
      checked = change.tree;
      return { stopped: false, exitCode: 0, cut: false, output: 'passed' };
    },
  });
  assert.equal(code, 1, String(stderr.read()));
  const record = stepRecordSchema().parse(JSON.parse(git('show', 'HEAD:steps/change/record.json')));
  const pass = { step: 'change', record, kept: record.kept, commit: git('rev-parse', 'HEAD') };
  assert.equal(record.outcome, 'refused');
  assert.equal(afterPass(outcomeOf(code), unservedSession(pass) !== undefined), 'relaunch');
  assert.equal(answers.length, reviewing ? 2 : 1);
  assert.equal(record.checked_tree, checked);
  assert.equal(Boolean(checked), reviewing);
  assert.equal(record.reviews[0]?.verdict, reviewing ? 'invalid' : undefined);
  assert.equal(git('show', 'HEAD:' + path), (reviewing ? after : source).trim());
  const line = publicPass(pass);
  const files = keepRefusedBuild(first, [{ pass, line }], output, trace);
  assert.ok(files.includes('work.bundle'), String(files));
  const summary = JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8'));
  assert.deepEqual(summary.passes, [JSON.parse(JSON.stringify(line))]);
  const usage = { inputTokens: 3, outputTokens: 2 };
  assert.deepEqual(summary.openai, [
    { role: 'build', model: build, status: reviewing ? 'served' : 'invalid', usage },
    ...(reviewing ? [{ role: 'review', model: review, status: 'invalid', usage }] : []),
  ]);
  assert.deepEqual(
    record.sessions.map(({ usage, exitCode, costUsd }) => [usage, exitCode, costUsd]),
    reviewing
      ? [
          [usage, 0, null],
          [usage, 1, null],
        ]
      : [[usage, 1, null]],
  );
  for (const file of files) assert.ok(!readFileSync(join(output, file)).includes(accessToken));
  const stream = (reviewing ? 'review.quality' : 'build') + '.stream.jsonl';
  const row = JSON.parse(readFileSync(join(deps.streams('change'), stream), 'utf8'));
  assert.equal(row.invalid, true);
  assert.ok(!JSON.stringify(row).includes(accessToken));

  // The actual next-pass reader must be able to consume the committed refusal.
  const next = join(root, 'intake', 'change-p2');
  const published = join(worktree, 'steps', 'change');
  const retained = join(root, 'state', 'steps', record.kept.run, 'change');
  const status = runStepNext(
    stepNextDependencies({
      argv: [process.execPath, 'step:next', published, retained, next],
      env: process.env,
      stdout: new PassThrough(),
      stderr,
    }),
  );
  assert.equal(status, 0, String(stderr.read()));
  const brief = readFileSync(join(next, 'brief.md'), 'utf8');
  assert.ok(!brief.includes(accessToken));
  assert.equal(JSON.parse(readFileSync(join(next, 'step.json'), 'utf8')).pass.number, 2);
  replies.limit = throttled;
  await assert.rejects(agent.build({ ...request(build), brief }), {
    message: 'BUILD_RESPONSES_EDIT_REFUSED',
  });
  assert.equal(await agent.ready(request(build).config), false);
  assert.equal(calls.filter((index) => index === 3).length, answers.length + 1);
  assert.deepEqual(JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8')), {
    ...summary,
    openai: [...summary.openai, { role: 'build', model: build, status: 'rate_limited', usage: null }],
  });
  assert.ok(existsSync(join(output, 'work.bundle')));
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
  edits,
  isolation,
  relaunch,
  interruptions,
  invalidBuild: refusedStep,
  invalidReview: refusedStep,
}[trial]();
assert.deepEqual(strays, []);
console.log(trial);
