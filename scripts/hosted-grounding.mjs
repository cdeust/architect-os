import './require-run.mjs';
import { hash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isUnanswered, reviewFolder, SILENCE, StepNameSchema, unanswered } from '@architect-os/contracts';
import { machineIndependentGitEnvironment, NO_TIME_LIMIT } from '@architect-os/sandbox/git-closed';
import { saysNothing } from '@architect-os/sandbox/github-answer';
import { committedTree } from '../packages/sandbox/dist/src/committed-tree.js';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { readAcceptedIntent } from '../tools/define/dist/src/infrastructure/hosted-request.js';
import { artifactPaths, exactPaths } from '../tools/loop/dist/src/domain/chain.js';
import { GitHubForge } from '../tools/loop/dist/src/infrastructure/github-forge.js';
import { productionCodeGraph } from '../tools/plan/dist/src/main.js';

const repository = 'cdeust/architect-os';
const api = 'https://api.github.com';
const invalid = 'SPEC_GROUNDING_INVALID';
const revision = /^[0-9a-f]{40}$/;

// checkStageBase has already fetched the selected object. Do not execute a checkout, filters or hooks.
// Copy Git blobs verbatim outside the runtime root, which the Codebase sandbox cannot read.
export async function observe(root, parent, decision, graph) {
  const { execution_sha: commit, step, accepted } = decision;
  if (!revision.test(commit) || !StepNameSchema.safeParse(step).success) throw Error(invalid);
  const tree = hostGit(
    'grounding',
    root,
    ['rev-parse', commit + '^{tree}'],
    machineIndependentGitEnvironment(),
    NO_TIME_LIMIT,
  )
    .toString()
    .trim();
  if (!revision.test(tree)) throw Error(invalid);
  const files = committedTree(root, [], undefined, commit);
  const dir = mkdtempSync(join(parent, 'define-source-'));
  try {
    if (files.entries.some((entry) => !entry.regular)) throw Error(invalid);
    const blobs = files.bytes(files.entries);
    const intent = reviewFolder(step) + '/intent.md';
    let source;
    for (const [i, entry] of files.entries.entries()) {
      if (
        /[\\\uFFFD]/u.test(entry.path) ||
        entry.path
          .split('/')
          .some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')
      )
        throw Error(invalid);
      const path = join(dir, entry.path);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, blobs[i], { flag: 'wx', mode: entry.mode === '100755' ? 0o500 : 0o400 });
      if (entry.path === intent) source = blobs[i];
    }
    const { feature_description } = await readAcceptedIntent(
      { step, execution_sha: commit, accepted },
      {
        file: async (sha, path) => (sha === commit && path === intent ? source : undefined),
      },
    );
    return await graph.grounding(dir, { commit, tree }, feature_description);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The loop has already validated each document merge. Recover the decision immediately before the
// approved Spec, even after an unrelated push, a Plan revert, or a fresh Spec following a revert.
export async function specBase(forge, step, execution) {
  const spec = artifactPaths(step, 'spec');
  const pages = [...artifactPaths(step, 'intent'), ...spec, ...artifactPaths(step, 'plan')];
  let found = false;
  const seen = new Set();
  for (let at = execution; revision.test(at) && !seen.has(at);) {
    seen.add(at);
    const commit = await forge.commit(at);
    if (commit.sha !== at) throw Error(invalid);
    if (found && commit.paths.some((path) => pages.includes(path))) return at;
    if (commit.paths.some((path) => spec.includes(path))) {
      if (!exactPaths(commit.paths, spec)) throw Error(invalid);
      found = true;
    }
    at = commit.parents[0];
  }
  throw Error(invalid);
}

export async function reservedDigest(access, base, step, feature, transport = fetch) {
  const name = 'loop / Spec attempt';
  const query = new URLSearchParams({ check_name: name, filter: 'all', per_page: '1' });
  const response = await transport(
    api + '/repos/' + repository + '/commits/' + base + '/check-runs?' + query,
    {
      redirect: 'error',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: 'Bearer ' + access.token,
        'x-github-api-version': '2022-11-28',
      },
    },
  ).catch(() => {
    throw unanswered(invalid);
  });
  if (response.status !== 200) throw (await saysNothing(response)) ? unanswered(invalid) : Error(invalid);
  if (response.headers.has('link')) throw Error(invalid);
  const data = await response.json().catch(() => {
    throw unanswered(invalid);
  });
  const check = data?.check_runs?.[0];
  const match = /^([1-9][0-9]*):([1-9][0-9]*):([a-z][a-z0-9-]*):([0-9a-f]{64}):([0-9a-f]{64})$/.exec(
    check?.external_id,
  );
  if (
    data?.total_count !== 1 ||
    !Array.isArray(data.check_runs) ||
    data.check_runs.length !== 1 ||
    // The GitHub Actions App on cdeust/architect-os, checked against main (§396).
    check?.app?.id !== 15368 ||
    check.app.slug !== 'github-actions' ||
    check.name !== name ||
    check.head_sha !== base ||
    check.status !== 'completed' ||
    check.conclusion !== 'neutral' ||
    typeof check.external_id !== 'string'
  )
    throw Error(invalid);
  // Only reservations issued in the exact pre-grounding format allow an ungrounded receipt.
  if (/^[1-9][0-9]*:[1-9][0-9]*$/.test(check.external_id)) return 'legacy';
  if (!match || match[3] !== step || match[4] !== feature) throw Error(invalid);
  return match[5];
}

async function ground(env) {
  const { STAGE: stage, STEP: step, EXECUTION_SHA: execution_sha, GITHUB_TOKEN: token } = env;
  if (
    (stage !== 'spec' && !token) ||
    !revision.test(execution_sha) ||
    !StepNameSchema.safeParse(step).success ||
    env.GITHUB_REPOSITORY !== repository ||
    !env.GITHUB_OUTPUT
  )
    throw Error(invalid);
  const accepted = { source_sha256: env.INTENT_SOURCE_SHA256, feature_sha256: env.INTENT_FEATURE_SHA256 };
  if (stage === 'spec') {
    const graph = await productionCodeGraph(
      join(env.RUNNER_TEMP, 'codebase', 'ai-architect-mcp-codebase'),
      resolve('tools/runtime/codebase-pins'),
      process.cwd(),
    );
    const packet = await observe(process.cwd(), env.RUNNER_TEMP, { step, execution_sha, accepted }, graph);
    const bytes = Buffer.from(JSON.stringify(packet));
    return 'packet=' + bytes.toString('base64') + '\ndigest=' + hash('sha256', bytes);
  }
  if (stage !== 'plan' && stage !== 'build') throw Error(invalid);
  const access = { api, repository, token, saysNothing };
  const base = await specBase(new GitHubForge(access), step, execution_sha);
  return 'digest=' + (await reservedDigest(access, base, step, accepted.feature_sha256));
}

if (import.meta.main) {
  try {
    appendFileSync(process.env.GITHUB_OUTPUT, (await ground(process.env)) + '\n');
  } catch (error) {
    // The word for which job-retry.yml starts the job again (docs/design/journal/445.md).
    if (isUnanswered(error)) console.log(SILENCE);
    console.error(invalid);
    process.exitCode = 1;
  }
}
