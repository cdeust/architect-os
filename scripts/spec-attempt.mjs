import './require-run.mjs';
import { appendFileSync } from 'node:fs';

// Resolve installed packages and the TypeScript loader only after the runtime guard.
const { provedIn } = await import('@architect-os/sandbox/proved-decisions');
const { isStepName } = await import('@architect-os/sandbox/step-record');
const { openaiEnabled } = await import('./openai-host.mjs');
const { jobTarget, targetPlace } = await import('./hosted-target.mjs');
const { settingsForLauncher } = await import('./planning-launcher.mjs');

const invalid = 'SPEC_ATTEMPT_HISTORY_INVALID';
const occupied = 'SPEC_ATTEMPT_ALREADY_STARTED';
const stale = 'BUILD_DESTINATION_NOT_INTEGRATED';
const unavailable = 'SPEC_PROVIDER_RUNNER_UNAVAILABLE';

// Both the initial branch pair and the single generation need a deployed model job.
// An omitted provider keeps the historical Claude route. An explicit provider is never replaced.
export async function hasHostedProviderJob(provider = 'anthropic', env = {}) {
  // OpenAI exchanges the identity of a job of the launcher's own workflow: a target has no such job.
  const configured =
    provider === 'anthropic' ||
    (provider === 'openai' && !targetPlace(env).foreign && openaiEnabled(env) === true);
  if (configured && provider === 'openai') {
    // Verify the exact pin and committed Build and Review replays before publishing an Intent or paying for planning.
    // The launcher independently repeats this check for each hosted generation and for the final Build reader.
    try {
      await settingsForLauncher(provider);
    } catch {
      return false;
    }
  }
  return (
    provedIn('planning_route')('selection', { configured, billingMatches: true, routeMatches: true }) ===
    'selected'
  );
}

function repositoryOf(env) {
  try {
    return jobTarget(env).repository;
  } catch {
    throw Error(invalid);
  }
}

// https://docs.github.com/en/rest/checks/runs#list-check-runs-for-a-git-reference
// The workflow serializes decisions for this step. Checks do not enforce a unique name.
// Never clear a reservation, including one whose create response the runner lost.
export async function assertFreshSpecAttempt(env, transport = fetch) {
  if (!(await hasHostedProviderJob(env.AOS_STAGE_PROVIDER, env))) throw Error(unavailable);
  if (env.STAGE !== 'spec' && env.STAGE !== 'plan' && env.STAGE !== 'build') throw Error(invalid);
  if (env.STAGE === 'build' && (!/^[0-9a-f]{40}$/.test(env.BASE_SHA) || env.GITHUB_SHA !== env.BASE_SHA))
    throw Error(stale);
  const label = { spec: 'Spec', plan: 'Plan', build: 'Build' }[env.STAGE];
  const name = 'loop / ' + label + ' attempt';
  const { GITHUB_TOKEN: token, EXECUTION_SHA: sha, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = env;
  if (
    typeof env.STEP !== 'string' ||
    !isStepName(env.STEP) ||
    !token ||
    (!/^[0-9a-f]{64}$/.test(env.DEFINE_GROUNDING_SHA256) &&
      (env.STAGE === 'spec' || env.DEFINE_GROUNDING_SHA256 !== 'legacy')) ||
    !/^[0-9a-f]{64}$/.test(env.INTENT_FEATURE_SHA256) ||
    !/^[0-9a-f]{40}$/.test(sha) ||
    !/^[1-9][0-9]*$/.test(run) ||
    !/^[1-9][0-9]*$/.test(attempt)
  )
    throw Error(invalid);
  const repository = repositoryOf(env);
  const api = 'https://api.github.com/repos/' + repository;

  async function request(path, body) {
    try {
      const response = await transport(api + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer ' + token,
          'x-github-api-version': '2022-11-28',
          ...(body && { 'content-type': 'application/json' }),
        },
        body: JSON.stringify(body),
      });
      if (response.status !== (body ? 201 : 200)) {
        await response.body?.cancel();
        throw Error(invalid);
      }
      return { data: await response.json(), paged: response.headers.has('link') };
    } catch {
      // Transport failures and malformed responses may contain credentials or private details.
      throw Error(invalid);
    }
  }

  const query = new URLSearchParams({ check_name: name, filter: 'all', per_page: '1' });
  const { data, paged } = await request('/commits/' + sha + '/check-runs?' + query);
  if (
    !Number.isSafeInteger(data?.total_count) ||
    data.total_count < 0 ||
    !Array.isArray(data.check_runs) ||
    data.check_runs.length !== Math.min(1, data.total_count)
  )
    throw Error(invalid);
  if (data.total_count) throw Error(occupied);
  if (paged) throw Error(invalid);

  // https://docs.github.com/en/rest/checks/runs#create-a-check-run
  const check = {
    name,
    head_sha: sha,
    external_id:
      env.STAGE === 'spec'
        ? [run, attempt, env.STEP, env.INTENT_FEATURE_SHA256, env.DEFINE_GROUNDING_SHA256].join(':')
        : run + ':' + attempt,
    status: 'completed',
    conclusion: 'neutral',
  };
  const { data: created } = await request('/check-runs', {
    ...check,
    output: {
      title: label + ' generation reserved',
      summary:
        'Reserved by [this attempt](https://github.com/' +
        repository +
        '/actions/runs/' +
        run +
        '/attempts/' +
        attempt +
        ').',
    },
  });
  if (
    !Number.isSafeInteger(created?.id) ||
    created.id < 1 ||
    !Object.entries(check).every(([key, value]) => created[key] === value)
  )
    throw Error(invalid);
  return attempt;
}

if (import.meta.main) {
  try {
    if (!process.env.GITHUB_OUTPUT) throw Error(invalid);
    const attempt = await assertFreshSpecAttempt(process.env);
    appendFileSync(process.env.GITHUB_OUTPUT, 'stage_attempt=' + attempt + '\n');
  } catch (error) {
    const code = error?.message;
    console.error(code === occupied || code === stale || code === unavailable ? code : invalid);
    process.exitCode = 1;
  }
}
