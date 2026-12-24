import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { parse } from 'yaml';

/** What release.yml and release-try.yml may do, and in which order (docs/design/journal/422.md); and their broken copies. */

interface Step {
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Job {
  if?: string;
  needs?: string | string[];
  environment?: unknown;
  concurrency?: unknown;
  outputs?: Record<string, string>;
  permissions?: Record<string, string>;
  uses?: string;
  with?: Record<string, string>;
  secrets?: unknown;
  steps?: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: unknown;
  jobs: Record<string, Job>;
}
export const RELEASE = 'release.yml';
export const RELEASE_TRY = 'release-try.yml';
export const RELEASE_TRY_CALL = `./.github/workflows/${RELEASE_TRY}`;
const MAIN = "github.repository == 'cdeust/architect-os' && github.ref == 'refs/heads/main'";
const TOKEN = '${{ github.token }}';
const ENTRY = './aos -- node --import tsx tools/release/src/hosted.ts';

const read = (text: string): Workflow => parse(text) as Workflow;
const needsOf = ({ needs }: Job): string[] => (needs === undefined ? [] : [needs].flat());

/** What each job may do with the token of the run. The one that waits for the owner may do nothing. */
const PERMISSIONS: Record<string, Record<string, string>> = {
  plan: { contents: 'read', deployments: 'read', actions: 'read' },
  build: { contents: 'read' },
  publish: { contents: 'write' },
  try: { contents: 'read' },
  authorise: {},
  apply: { contents: 'write', deployments: 'write', actions: 'read' },
  check: { contents: 'read' },
};
/** What the two jobs that decide are asked. The weekly run has no input: it rehearses in staging. */
const REQUEST = {
  GH_TOKEN: TOKEN,
  OPERATION: "${{ inputs.operation || 'rehearse' }}",
  ENVIRONMENT: "${{ inputs.environment || 'staging' }}",
  SUSPECT: '${{ inputs.suspect }}',
  FROM: '${{ inputs.from }}',
};

export function checkRelease(text: string): void {
  const doc = read(text);
  assert.ok(!/\bsecrets\b/.test(text.replace(/^\s*#.*$/gm, '')), 'the release holds a secret');
  assert.deepEqual(doc.on, {
    workflow_dispatch: {
      inputs: {
        operation: {
          description: 'What to do',
          type: 'choice',
          options: ['status', 'deploy', 'rollback', 'rehearse'],
          required: true,
        },
        environment: {
          description: 'Where',
          type: 'choice',
          options: ['staging', 'production'],
          default: 'staging',
        },
      },
    },
    workflow_call: {
      inputs: {
        operation: { type: 'string', required: true },
        environment: { type: 'string', required: true },
        suspect: {
          description: 'Go back only if that takes this commit away',
          type: 'string',
          required: true,
        },
        from: { description: 'Go back only from this version', type: 'string', required: true },
      },
      outputs: {
        plan: { description: 'What the run decided to change', value: '${{ jobs.plan.outputs.plan }}' },
      },
    },
    schedule: [{ cron: '23 4 * * 2' }],
  });
  assert.deepEqual(
    Object.fromEntries(Object.entries(doc.jobs).map(([id, job]) => [id, job.permissions])),
    PERMISSIONS,
    'a job holds another permission',
  );
  const { plan, authorise, apply, publish } = doc.jobs;
  assert.equal(plan?.if, MAIN, 'the plan is made elsewhere than on main');
  assert.deepEqual(
    Object.entries(doc.jobs)
      .filter(([, job]) => job.environment !== undefined)
      .map(([id, job]) => [id, job.environment]),
    [['authorise', 'production']],
    'the owner is asked elsewhere',
  );
  assert.deepEqual(
    [authorise?.steps?.length, authorise?.steps?.[0]?.uses, authorise?.steps?.[0]?.env],
    [1, undefined, undefined],
    'the job that waits for the owner does something',
  );
  // Not on the workflow, nor on the job that waits: a deployment nobody approved would hold every rollback back.
  assert.equal(doc.concurrency, undefined);
  assert.deepEqual(
    Object.entries(doc.jobs)
      .filter(([, job]) => job.concurrency !== undefined)
      .map(([id, job]) => [id, job.concurrency]),
    [['apply', { group: 'release-apply', 'cancel-in-progress': false, queue: 'max' }]],
    'two changes may run at the same time, or one is dropped',
  );
  const decides = (job: Job | undefined) => job?.steps?.at(-1);
  assert.deepEqual([decides(plan)?.run, decides(plan)?.env], [`${ENTRY} plan`, REQUEST]);
  assert.deepEqual(
    [decides(apply)?.run, decides(apply)?.env],
    [`${ENTRY} apply`, { ...REQUEST, PLAN: '${{ needs.plan.outputs.plan }}' }],
  );
  const release = decides(publish);
  assert.deepEqual(release?.env, {
    GH_TOKEN: TOKEN,
    TAG: '${{ fromJSON(needs.plan.outputs.plan).build }}',
  });
  // What it asks of GitHub is played by release-workflow.feature.
  assert.equal(release?.run, 'python3 -I scripts/ci_publish_version.py version');
  // A job that starts again alone finds no archive under the number of its own attempt.
  assert.deepEqual(
    [
      doc.jobs['build']?.outputs?.['archives'],
      doc.jobs['build']?.steps?.at(-1)?.id,
      publish?.steps?.at(-2)?.with?.['artifact-ids'],
    ],
    ['${{ steps.archives.outputs.artifact-id }}', 'archives', '${{ needs.build.outputs.archives }}'],
    'the publication does not take the archives that were built',
  );
  for (const [id, versions] of [
    ['try', 'tries'],
    ['check', 'checks'],
  ] as const)
    assert.deepEqual(
      [doc.jobs[id]?.uses, doc.jobs[id]?.with],
      [RELEASE_TRY_CALL, { versions: `\${{ toJSON(fromJSON(needs.plan.outputs.plan).${versions}) }}` }],
    );
}

/** The called file: from main alone, it reads; the step that runs the program of a version is given no token. */
export function checkReleaseTry(text: string): void {
  const doc = read(text);
  assert.deepEqual(Object.keys(doc.on), ['workflow_call']);
  const { install, ...others } = doc.jobs;
  assert.deepEqual([others, install?.if, install?.permissions], [{}, MAIN, { contents: 'read' }]);
  assert.deepEqual(
    (install?.steps ?? []).filter((step) => JSON.stringify(step).includes('token')).map(({ name }) => name),
    ['Download it from its public address'],
    'the program of a version is given a token',
  );
  const [download, program] = (install?.steps ?? []).slice(-2);
  assert.match(download?.run ?? '', /sh scripts\/fetch-preview-version "\$TAG" "\$TARGET" /);
  assert.deepEqual(
    [program?.run, program?.env],
    [
      'sh scripts/try-preview-bundle "$ARCHIVE" "$RUNNER_TEMP/program"',
      { ARCHIVE: '${{ steps.download.outputs.archive }}' },
    ],
  );
}

type Result = 'success' | 'failure' | 'skipped';
/** What the job `plan` hands to the others, as tools/release writes it. */
export interface Decided {
  build: string | null;
  tries: string[];
  authorise: boolean;
  changes: unknown[];
  checks: string[];
}

/**
 * The jobs that run for a plan, as GitHub decides it ("Expressions", docs.github.com): a condition without a status
 * function holds only when every job it needs, near or far, succeeded; `&&`, `||`, `==`, `!=` and `!` read as they do
 * here. `failing` is the job that fails, if one does.
 */
export function jobsOf(text: string, decided: Decided, failing?: string): string[] {
  const { jobs } = read(text);
  const results: Record<string, Result> = {};
  const needed = (id: string): string[] => needsOf(jobs[id]!).flatMap((name) => [name, ...needed(name)]);
  for (const [id, job] of Object.entries(jobs)) {
    const before = needed(id);
    assert.ok(
      before.every((name) => results[name] !== undefined),
      `${id} is written before a job it needs`,
    );
    const condition = job.if ?? 'true';
    const alone = /\b(?:cancelled|always|failure|success)\(\)/.test(condition);
    const holds: unknown =
      (alone || before.every((name) => results[name] === 'success')) &&
      runInNewContext(condition, {
        cancelled: () => false,
        fromJSON: JSON.parse,
        github: { repository: 'cdeust/architect-os', ref: 'refs/heads/main' },
        needs: Object.fromEntries(
          needsOf(job).map((name) => [
            name,
            {
              result: results[name],
              outputs: { plan: results[name] === 'success' ? JSON.stringify(decided) : '' },
            },
          ]),
        ),
      });
    results[id] = holds === true ? (id === failing ? 'failure' : 'success') : 'skipped';
  }
  return Object.keys(results).filter((id) => results[id] !== 'skipped');
}

const at = (yaml: string, find: string, replace: string): string => {
  assert.ok(yaml.includes(find), `the committed file no longer has: ${find}`);
  return yaml.replace(find, () => replace);
};

export const RELEASE_BREAKS: Record<string, (yaml: string) => string> = {
  'that runs on another branch': (yaml) => at(yaml, " && github.ref == 'refs/heads/main'", ''),
  'started by a push too': (yaml) => at(yaml, '\non:\n', '\non:\n  push:\n'),
  'that deploys each week': (yaml) =>
    at(yaml, "inputs.operation || 'rehearse'", "inputs.operation || 'deploy'"),
  'that rehearses on users': (yaml) =>
    at(yaml, "inputs.environment || 'staging'", "inputs.environment || 'production'"),
  'that asks nobody before production': (yaml) => at(yaml, '    environment: production\n', ''),
  'that changes production in the job that waits': (yaml) =>
    at(
      yaml,
      '    environment: production\n    permissions: {}\n',
      '    environment: production\n    permissions:\n      contents: write\n',
    ),
  'whose rollback waits behind a deployment nobody approved': (yaml) =>
    at(yaml, '\npermissions: {}\n', '\npermissions: {}\n\nconcurrency:\n  group: release\n'),
  'that drops a change that waits': (yaml) => at(yaml, '      queue: max\n', ''),
  'whose plan may write': (yaml) => at(yaml, '      deployments: read', '      deployments: write'),
  'whose publication looks for the archives of its own attempt': (yaml) =>
    at(yaml, 'artifact-ids: ${{ needs.build.outputs.archives }}', 'name: version-${{ github.run_attempt }}'),
  'that applies something else than the plan': (yaml) => at(yaml, '.plan).changes) }}', '.plan)) }}'),
  'that holds a secret': (yaml) =>
    at(yaml, 'GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ secrets.RELEASE_TOKEN }}'),
  'that gives a token to the program it tries': (yaml) =>
    at(
      yaml,
      '        env:\n          ARCHIVE',
      '        env:\n          GH_TOKEN: ${{ github.token }}\n          ARCHIVE',
    ),
  'that tries a version with a right to write': (yaml) =>
    at(yaml, '      contents: read\n', '      contents: write\n'),
};
