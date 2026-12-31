// What GitHub tells the job that builds, and the copies of it that name another place than the accepted one.
import { hash } from 'node:crypto';
import { join } from 'node:path';

const workflow = '/.github/workflows/loop-stage.yml@refs/heads/main';

/** One wrong coordinate each: every other one stays right, so nothing else can refuse the job. */
const elsewhere = {
  'another launcher': ({ execution }) => ({ GITHUB_SHA: execution }),
  'another ref': () => ({ GITHUB_REF: 'refs/heads/other' }),
  'another workflow': ({ repository }) => ({
    GITHUB_WORKFLOW_REF: repository + workflow.replace('loop-stage', 'other'),
  }),
  'another workspace': ({ root }) => ({ GITHUB_WORKSPACE: join(root, 'docs') }),
  'another folder': ({ root }) => void process.chdir(join(root, 'docs')),
};
export const misplaced = Object.keys(elsewhere);

const groundings = {
  'changed grounding': hash('sha256', 'other'),
  'missing grounding': '',
  'legacy claim': 'legacy',
};

export function placeJob(trial, job) {
  Object.assign(
    process.env,
    {
      GITHUB_EVENT_NAME: 'workflow_run',
      GITHUB_EVENT_PATH: job.event,
      GITHUB_REF: 'refs/heads/main',
      GITHUB_REPOSITORY: job.repository,
      GITHUB_WORKFLOW_REF: job.repository + workflow,
      GITHUB_API_URL: 'https://api.github.com',
      GITHUB_WORKSPACE: job.root,
      GITHUB_SHA: job.main,
      STEP: job.step,
      EXECUTION_SHA: job.execution,
      BASE_SHA: job.base,
      DEFINE_GROUNDING_SHA256: groundings[trial] ?? job.grounding ?? 'legacy',
      INTENT_SOURCE_SHA256: job.accepted.source_sha256,
      INTENT_FEATURE_SHA256: job.accepted.feature_sha256,
    },
    elsewhere[trial]?.(job),
  );
}
