// Use only in-memory endpoints. No credential, credential file or external request is needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { openaiEnabled, openaiHost } from '../../scripts/openai-host.mjs';
import { workloadIdentity } from '../../scripts/openai-wif.mjs';
import { qualifyOpenAI } from '../../scripts/qualify-openai.mjs';
import {
  approvedSourceFiles,
  directClient,
  responsesAgent,
  specimenAgent,
} from '../../scripts/openai-agent.mjs';
import { readChange } from '../../packages/sandbox/dist/src/tree-fingerprint.js';

const [, , trial, root] = process.argv;
mkdirSync(join(root, 'state'), { mode: 0o700 });
const now = Math.floor(Date.now() / 1000);
const build = 'gpt-6.2-astra';
const review = 'gpt-6.2-sol';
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
  organizationId: 'org_test',
  projectId: 'proj_test',
  identityProviderId: 'idp_test',
  serviceAccountId: 'svc_test',
  maxRequests: 4,
  maxTotalTokens: 500,
  maxOutputTokens: 50,
};
let run = 0;
function environment(job = 'generate-openai', stage = 'spec', budget = {}, changes = {}) {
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
    AOS_OPENAI_GRANT: JSON.stringify({ ...grant, ...budget }),
    ...changes,
  };
}
function server(env, options = {}) {
  const calls = [];
  const answers = [];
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
      return Response.json({ value: jwt });
    }
    assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body);
    if (index === 1) {
      assert.equal(headers.has('authorization'), false);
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
    assert.equal(headers.get('OpenAI-Organization'), grant.organizationId);
    assert.equal(headers.get('OpenAI-Project'), grant.projectId);
    assert.deepEqual(body.tools, []);
    for (const value of [jobToken, accessToken, jwt]) assert.ok(!init.body.includes(value));
    if (index === 2) {
      assert.equal(headers.get('accept'), 'application/json');
      return Response.json({ object: 'response.input_tokens', input_tokens: options.count ?? 3 });
    }
    assert.equal(index, 3);
    const { model, store, stream, max_output_tokens, service_tier } = body;
    assert.deepEqual(
      { store, stream, max_output_tokens, service_tier },
      { store: false, stream: true, max_output_tokens: grant.maxOutputTokens, service_tier: 'default' },
    );
    if (options.limit)
      return Response.json(
        { error: { message: accessToken, code: 'credit_balance_exhausted' } },
        { status: 429 },
      );
    answers.push(body);
    const text = options.answer?.(body) ?? 'A message';
    const response = {
      id: options.id ?? 'resp_' + answers.length,
      model: options.model ?? model,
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
  return { calls, transport, answers };
}
function scrubbed(env) {
  assert.ok(!('ACTIONS_ID_TOKEN_REQUEST_URL' in env));
  assert.ok(!('ACTIONS_ID_TOKEN_REQUEST_TOKEN' in env));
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
async function authority() {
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
    { AOS_OPENAI_SERVICE_ACCOUNT_ID: '' },
    { ACTIONS_ID_TOKEN_REQUEST_TOKEN: '' },
    { GITHUB_SHA: 'main' },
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
async function budget() {
  for (const change of [
    { paidFallback: true },
    { funding: 'postpaid' },
    { serviceAccountId: 'other' },
    { identityProviderId: 'other' },
    { expiresAt: now - 1 },
    { maxTotalTokens: 50 },
    { maxRequests: 0 },
    { maxOutputTokens: -1 },
    { extra: 'other' },
  ]) {
    const env = environment('generate-openai', 'spec', change);
    assert.equal(openaiEnabled(env), false);
    const { calls, transport } = server(env);
    assert.throws(() => openaiHost(env, transport), { message: 'HOSTED_OPENAI_GRANT_REFUSED' });
    scrubbed(env);
    assert.deepEqual(calls, []);
  }
  const duplicate = environment();
  duplicate.AOS_OPENAI_GRANT = duplicate.AOS_OPENAI_GRANT.replace('{', '{"paidFallback":true,');
  assert.equal(openaiEnabled(duplicate), false);
  const env = environment('generate-openai', 'plan', { maxRequests: 1, maxTotalTokens: 53 });
  const restart = { ...env };
  assert.ok(openaiEnabled(env));
  const { transport, calls } = server(env);
  const host = openaiHost(env, transport);
  scrubbed(env);
  assert.equal(await host.ready('other'), false);
  assert.equal(await host.ready(build), true);
  const answer = await host.answer(build, 'Only the host can read this prompt', 30, 'high');
  assert.equal(answer.text, 'A message');
  assert.deepEqual(answer.receipt, {
    model: build,
    terminal: 'completed',
    request: 1,
    inputTokens: 3,
    outputTokens: 2,
  });
  assert.equal(await host.ready(review), false);
  assert.equal(await openaiHost(restart, transport).ready(build), false);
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
      { request: 1, reserved: 53 },
      { request: 1, id: 'resp_1', model: build, inputTokens: 3, outputTokens: 2 },
    ],
  );
  const tight = environment('generate-openai', 'plan', { maxTotalTokens: 52 });
  const counted = server(tight);
  await assert.rejects(openaiHost(tight, counted.transport).answer(build, 'p', 30), {
    message: 'HOSTED_OPENAI_BUDGET',
  });
  assert.deepEqual(counted.calls, [0, 1, 2]);
  const panel = environment('generate-openai', 'plan', { maxRequests: 1 });
  const racing = server(panel);
  const guarded = openaiHost(panel, racing.transport);
  await Promise.allSettled([guarded.answer(build, 'a', 30), guarded.answer(review, 'b', 30)]);
  assert.equal(racing.calls.filter((c) => c === 3).length, 1);
  for (const opts of [
    { limit: true },
    { model: 'other' },
    { count: 2 },
    { usage: { output_tokens: 51, total_tokens: 54 } },
    { usage: { output_tokens: 0, total_tokens: 3 } },
    { id: 'invalid' },
    { usage: { total_tokens: 12 } },
  ]) {
    const env = environment();
    const restarted = { ...env };
    const { transport, calls } = server(env, opts);
    const host = openaiHost(env, transport);
    await assert.rejects(host.answer(build, 'p', 30), {
      message: opts.limit ? 'HOSTED_OPENAI_LIMIT_REACHED' : 'HOSTED_OPENAI_RESPONSE_REFUSED',
    });
    assert.equal(await host.ready(build), false);
    await assert.rejects(host.answer(review, 'q', 30));
    assert.deepEqual(calls, [0, 1, 2, 3]);
    assert.throws(() => openaiHost(restarted, transport), { message: 'HOSTED_OPENAI_USAGE_INVALID' });
  }
  for (const limit of [{ maxRequests: 5 }, { maxRequests: 6, maxTotalTokens: 305 }]) {
    const early = environment('qualify', 'specimens', limit);
    const blocked = server(early);
    await assert.rejects(qualifyOpenAI(early, [], blocked.transport), { message: 'HOSTED_OPENAI_BUDGET' });
    assert.deepEqual(blocked.calls, []);
  }
  const capacity = environment('qualify', 'specimens', { maxRequests: 6, maxTotalTokens: 306 });
  openaiHost(capacity, server(capacity).transport).requireCapacity(6);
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
    const input = { ...request(build), brief: 'Previous review requires changing ' + edit.path };
    await assert.rejects(agent.build(input), { message: 'BUILD_RESPONSES_EDIT_REFUSED' });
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
await { identity, authority, budget, edits, isolation, relaunch }[trial]();
console.log(trial);
