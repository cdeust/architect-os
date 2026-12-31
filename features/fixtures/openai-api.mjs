// The fixtures of the OpenAI host: its declaration, the endpoints it asks, in memory, and what its log can say.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { codexModels } from '@architect-os/contracts';

export const [, , trial, root] = process.argv;
mkdirSync(join(root, 'state'), { mode: 0o700 });
export const now = Math.floor(Date.now() / 1000);
export const [build, review] = codexModels;
export const repo = 'cdeust/architect-os';
export const ref = 'refs/heads/main';
export const api = 'https://api.openai.com/v1';
export const jobToken = 'fixture-job';
export const accessToken = 'fixture-access';
export const oidc = 'https://objects.actions.githubusercontent.com/identity?api-version=fixture';
export const exchange = 'https://auth.openai.com/oauth/token';
export const urls = [
  oidc + '&audience=' + encodeURIComponent(api),
  exchange,
  api + '/responses/input_tokens',
  api + '/responses',
];
export const grant = {
  version: 1,
  funding: 'pro-200-grant-only',
  paidFallback: false,
  expiresAt: now + 3600,
  identityProviderId: 'idp_test',
  serviceAccountId: 'svc_test',
};
// The host prints the name of a limit of OpenAI, never its text, and that of a model it did not ask for.
export const logged = [];
export const strays = [];
console.error = (...line) => {
  logged.push(...line);
  const known = /^HOSTED_OPENAI_(?:CREDIT_EXHAUSTED|LIMIT_REACHED|MODEL_MISMATCH(?:=[a-z0-9.-]+)?)$/;
  strays.push(...line.filter((text) => !known.test(text)));
};
let run = 0;
export function environment(job = 'generate-openai', stage = 'spec', declared = {}, changes = {}) {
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
/** The request the host sends, as text or as bytes. */
export const sentBody = ({ body }) => JSON.parse(Buffer.from(body));
export function server(env, options = {}) {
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
    const body = sentBody(init);
    const sent = JSON.stringify(body);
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
    if (!options.session) assert.deepEqual(body.tools, []);
    for (const value of [jobToken, accessToken, jwt]) assert.ok(!sent.includes(value));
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
    // Its own name, before another request of the same panel comes.
    const id = options.id ?? 'resp_' + answers.push(body);
    const text = options.answer?.(body) ?? 'A message';
    // A session gives the items of its answer; a request can also end with its signal.
    const output = (await options.session?.(body, init.signal)) ?? [
      { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] },
    ];
    const response = {
      id,
      model: options.model ?? body.model,
      status: 'completed',
      usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5, ...options.usage },
      output,
    };
    return new Response(
      'event: response.completed\ndata: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    );
  };
  return { calls, transport, answers, counted };
}
export function scrubbed(env) {
  assert.ok(!('ACTIONS_ID_TOKEN_REQUEST_URL' in env));
  assert.ok(!('ACTIONS_ID_TOKEN_REQUEST_TOKEN' in env));
}
/** A 429, as https://developers.openai.com/api/docs/guides/error-codes describes it. */
export const limited =
  (code, { type, headers } = {}) =>
  () =>
    Response.json({ error: { message: accessToken, code, type } }, { status: 429, headers });
export const exhausted = limited('credit_balance_exhausted');
export const capped = limited('project_spend_limit_exceeded');
/** The rows of the journal of a job. */
export const journalOf = (env) =>
  readFileSync(join(root, 'state', 'openai', `${env.GITHUB_RUN_ID}-1-${env.GITHUB_JOB}.jsonl`), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
