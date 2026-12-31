// The OpenAI API identity belongs to this job alone. The authority is OpenAI's exact service
// account mapping, including repository, ref, workflow_ref, environment and runner_environment.
// https://developers.openai.com/api/docs/guides/workload-identity-federation/github-actions
// https://developers.openai.com/api/reference/workload-identity-federation
import './require-run.mjs';

const repository = 'cdeust/architect-os';
const ref = 'refs/heads/main';
const audience = 'https://api.openai.com/v1';
const issuer = 'https://token.actions.githubusercontent.com';
const tokenEndpoint = 'https://auth.openai.com/oauth/token';
const positive = (n) => Number.isSafeInteger(n) && n > 0;
// Never a key: OpenAI starts each of them with `sk-`.
export const identifier = (id) => typeof id === 'string' && /^(?!sk-)[a-zA-Z0-9_-]+$/.test(id);
const bearer = (s) => typeof s === 'string' && /^[A-Za-z0-9._~+/-]+=*$/.test(s);

// Each permission documented as enough for POST /v1/responses.
// https://developers.openai.com/api/docs/guides/terraform/service-accounts#assign-least-privilege-permissions
// https://developers.openai.com/api/docs/guides/rbac#batch-permission-implications
const sufficient = ['api.responses.write', 'api.model.request'];
// The names that may come with it. OpenAI does not publish every name of the Responses resource, and
// its mapping is the authority. It documents some permissions in pairs, with and without `api.`: a name
// without it is admitted here, never counted as enough. Any other resource, List models included, is
// access never used here.
const sameResource = /^(?:api\.)?(?:responses\.[a-z_]+|model\.request)$/;
// Dotted lowercase words, as every documented name. An encoded token or an identifier is not one.
const permission = /^[a-z_]+(\.[a-z_]+)+$/;

// A list in any order, where a repeated name is a reply nobody documented.
function admittedScope(scope) {
  const names = scope.split(' ');
  return (
    sufficient.some((name) => names.includes(name)) &&
    names.every((name) => sameResource.test(name)) &&
    new Set(names).size === names.length
  );
}

// What a public log may show of a refused scope: the names, and how many other words came with them.
function receivedScope(scope, token) {
  if (scope === undefined) return 'absent';
  if (typeof scope !== 'string') return 'not text';
  const words = scope.split(' ');
  const names = words.filter((word) => permission.test(word) && !token.includes(word));
  const withheld = words.length - names.length;
  return (withheld ? [...names, '(' + withheld + ' withheld)'] : names).join(' ');
}

// The JSON of an accepted answer. A refused one is refused at its status: its text may never end, so
// its connection is given up and nothing waits for it. Each caller names its own refusal. Neither OAuth
// error descriptions nor a provider's non-JSON response are safe diagnostics for a public workflow.
export async function acceptedJson(response) {
  if (response.status !== 200 || !/^application\/json\s*(;|$)/.test(response.headers.get('content-type'))) {
    response.body.cancel().catch(() => {});
    throw Error();
  }
  return response.json();
}

function trustedJob(env) {
  const dispatched = env.GITHUB_JOB === 'qualify';
  const file = dispatched ? 'openai-qualification' : 'loop-stage';
  const workflow = repository + '/.github/workflows/' + file + '.yml@' + ref;
  const event = dispatched ? 'workflow_dispatch' : 'workflow_run';
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_REF !== ref ||
    env.GITHUB_WORKFLOW_REF !== workflow ||
    env.GITHUB_EVENT_NAME !== event ||
    !/^[0-9a-f]{40}$/.test(env.GITHUB_SHA) ||
    !/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID) ||
    !/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ATTEMPT)
  )
    throw Error();
  if (dispatched) {
    if (
      env.GITHUB_ACTOR !== 'cdeust' ||
      env.GITHUB_TRIGGERING_ACTOR !== 'cdeust' ||
      env.GITHUB_RUN_ATTEMPT !== '1' ||
      !['identity', 'specimens'].includes(env.AOS_OPENAI_MODE)
    )
      throw Error();
  } else if (
    env.AOS_STAGE_PROVIDER !== 'openai' ||
    env.STAGE_ATTEMPT !== env.GITHUB_RUN_ATTEMPT ||
    !(
      (env.GITHUB_JOB === 'generate-openai' && ['spec', 'plan'].includes(env.STAGE)) ||
      (env.GITHUB_JOB === 'build-openai' && env.STAGE === 'build')
    )
  )
    throw Error();
  return {
    iss: issuer,
    aud: audience,
    repository,
    ref,
    workflow_ref: workflow,
    environment: 'openai-bot',
    event_name: event,
    runner_environment: 'github-hosted',
    sha: env.GITHUB_SHA,
    run_id: env.GITHUB_RUN_ID,
    run_attempt: env.GITHUB_RUN_ATTEMPT,
  };
}

// Only these locally created refusals carry a public stage. Never read a message, cause
// or property from a thrown value to construct a workflow diagnostic. A refused scope adds the
// permission names of the reply, read before the refusal by receivedScope alone.
const stages = new WeakMap();
function refusal(code, stage) {
  const error = Error(code);
  stages.set(error, stage);
  return error;
}

export function identityRefusalStage(mode, error) {
  return mode === 'identity' ? stages.get(error) : undefined;
}

// A local mismatch stops before exchange. Only OpenAI verifies the signed JWT and authorizes
// the workload. No job identity, token or request capability is written to a file or output.
export function workloadIdentity(env, transport = fetch) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const token = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  delete env.ACTIONS_ID_TOKEN_REQUEST_URL;
  delete env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  let setup = 'job';
  try {
    const expected = trustedJob(env);
    setup = 'credentials';
    const provider = env.AOS_OPENAI_IDENTITY_PROVIDER_ID;
    const service = env.AOS_OPENAI_SERVICE_ACCOUNT_ID;
    if (
      !identifier(provider) ||
      !identifier(service) ||
      !bearer(token) ||
      [
        'OPENAI_API_KEY',
        'OPENAI_ADMIN_KEY',
        'CODEX_API_KEY',
        'ANTHROPIC_API_KEY',
        'CLAUDE_CODE_OAUTH_TOKEN',
      ].some((key) => env[key] !== undefined)
    )
      throw Error();
    setup = 'github-url';
    const request = new URL(url);
    // Hosted runners obtain identity under *.actions.githubusercontent.com.
    // https://docs.github.com/en/actions/reference/runners/github-hosted-runners
    if (
      request.protocol !== 'https:' ||
      !request.hostname.endsWith('.actions.githubusercontent.com') ||
      request.port ||
      request.username ||
      request.password ||
      request.hash ||
      request.searchParams.has('audience')
    )
      throw Error();
    request.searchParams.set('audience', audience);
    return async (signal) => {
      let stage = 'interrupted';
      try {
        signal.throwIfAborted();
        stage = 'github-request';
        const options = { signal, redirect: 'error', cache: 'no-store' };
        const github = await transport(request.href, {
          ...options,
          method: 'GET',
          headers: { authorization: 'Bearer ' + token, accept: 'application/json' },
        });
        stage = github.status === 200 ? 'github-reply' : 'github-http';
        const { value } = await acceptedJson(github);
        // Only the claims are read here: OpenAI judges the form and the signature of the whole.
        const claims = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString());
        stage = 'github-claims';
        if (
          !Object.entries(expected).every(([key, match]) => claims[key] === match) ||
          !positive(claims.exp) ||
          claims.exp <= Date.now() / 1000
        )
          throw Error();
        stage = 'openai-request';
        const openai = await transport(tokenEndpoint, {
          ...options,
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({
            grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
            subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
            subject_token: value,
            identity_provider_id: provider,
            service_account_id: service,
          }),
        });
        stage = openai.status === 200 ? 'openai-reply' : 'openai-http';
        const result = await acceptedJson(openai);
        stage = 'token-contract';
        if (
          result.token_type !== 'Bearer' ||
          result.issued_token_type !== 'urn:ietf:params:oauth:token-type:access_token' ||
          !bearer(result.access_token) ||
          result.refresh_token !== undefined
        )
          throw Error();
        stage = 'token-lifetime';
        if (
          !positive(result.expires_in) ||
          !positive(result.expires_at) ||
          result.expires_at <= Date.now() / 1000 ||
          result.expires_at > claims.exp
        )
          throw Error();
        stage = 'token-scope: ' + receivedScope(result.scope, result.access_token);
        // A reply without text here is refused by the split itself.
        if (!admittedScope(result.scope)) throw Error();
        return result.access_token;
      } catch {
        throw refusal('HOSTED_OPENAI_EXCHANGE_REFUSED', stage);
      }
    };
  } catch {
    throw refusal('HOSTED_OPENAI_IDENTITY_REFUSED', setup);
  }
}
