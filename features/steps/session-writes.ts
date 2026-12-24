import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { ROOT, Then } from './helpers.js';

/**
 * What a job that gives a session to the model may do on GitHub: read. So scripts/ci_job_retry.py starts such a job again
 * without asking how far its session went (docs/design/journal/445.md). A session that may write would do twice what it did
 * before it was lost: it would need the decision that ai-architect-mcp-codebase proves for its own (ADR-0065, point 17).
 */
interface Job {
  permissions?: Record<string, string> | string;
  steps?: { uses?: string; with?: Record<string, unknown> }[];
}
interface Workflow {
  permissions?: Job['permissions'];
  jobs: Record<string, Job>;
}
const DIRECTORY = join(ROOT, '.github/workflows');
/** What opens the model, by its account or by the identity of the run. */
const MODEL = /^(?:CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_[A-Z_]+)$/;
/** What the runs of the scan hand to each other as secrets, for their logs not to show them: texts, and no key. */
const TEXTS = ['CANDIDATES', 'VERDICTS'];
/** Its identity token opens the model, and nothing on GitHub (docs.github.com, "OpenID Connect"). */
const IDENTITY = 'id-token';

const secretsOf = (job: Job): string[] =>
  [...stringify(job.steps ?? []).matchAll(/\bsecrets\.(\w+)/g)].map(([, name]) => name!);
/** The jobs of `workflow` that give a session to the model, by their name. A job that calls a file has no step. */
const sessionsOf = ({ jobs }: Workflow): [string, Job][] =>
  Object.entries(jobs).filter(([, job]) => secretsOf(job).some((name) => MODEL.test(name)));

/** What lets a session of `workflow` write on GitHub. */
function writesOf(workflow: Workflow): string[] {
  return sessionsOf(workflow).flatMap(([id, job]) => {
    const granted = job.permissions ?? workflow.permissions;
    // Without a word, or with one for all, GitHub decides what the token may do.
    const rights =
      typeof granted === 'object'
        ? Object.entries(granted).filter(([name, right]) => right !== 'read' && name !== IDENTITY)
        : [['every right', String(granted)]];
    const tokens = (job.steps ?? []).flatMap(({ with: given }) => {
      const token = given?.['github_token'];
      return token === undefined || token === '${{ github.token }}' ? [] : [['github_token', String(token)]];
    });
    const keys = secretsOf(job)
      .filter((name) => !MODEL.test(name) && !TEXTS.includes(name))
      .map((name) => ['secret', name]);
    // The action takes the token of its own App, which may write, where it is given none.
    const silent = (job.steps ?? [])
      .filter(
        ({ uses, with: given }) =>
          uses?.startsWith('anthropics/claude-code-action@') && !given?.['github_token'],
      )
      .map(() => ['github_token', 'the one of the App']);
    return [...rights, ...tokens, ...keys, ...silent].map((said) => `${id}: ${said.join(' ')}`);
  });
}
const read = (file: string): Workflow => parse(readFileSync(join(DIRECTORY, file), 'utf8')) as Workflow;

Then('no job that gives a session to the model may write on GitHub', function () {
  const files = readdirSync(DIRECTORY);
  // Each file that names the key of the model gives a session, or hands the key to a file that does.
  const sessions = files.flatMap((file) => sessionsOf(read(file)).map(([id]) => `${file} ${id}`));
  assert.ok(sessions.length > 0);
  assert.deepEqual(
    files.flatMap((file) => writesOf(read(file)).map((said) => `${file} ${said}`)),
    [],
  );
});

/** How a session of the review could write, and what is said of it. */
const BREAKS: Record<string, { change: (job: Job, workflow: Workflow) => void; said: string }> = {
  'its job may write the contents': {
    change: (job) => (job.permissions = { contents: 'write' }),
    said: 'contents write',
  },
  'its job says nothing of its rights, nor does the workflow': {
    change: (job, workflow) => [job, workflow].forEach((one) => delete one.permissions),
    said: 'every right undefined',
  },
  'its job has every right, in one word': {
    change: (job) => (job.permissions = 'write-all'),
    said: 'every right write-all',
  },
  'its job holds the key of an App': {
    change: (job) =>
      job.steps!.push({ with: { 'private-key': '${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}' } }),
    said: 'secret AOS_DELIVERY_APP_PRIVATE_KEY',
  },
  'it is given another token': {
    change: (job) => (sessionStep(job).with!['github_token'] = '${{ steps.app.outputs.token }}'),
    said: 'github_token ${{ steps.app.outputs.token }}',
  },
  'it is given no token': {
    change: (job) => delete sessionStep(job).with!['github_token'],
    said: 'github_token the one of the App',
  },
};
const sessionStep = ({ steps = [] }: Job) =>
  steps.find(({ uses }) => uses?.startsWith('anthropics/claude-code-action@'))!;

Then('a review whose session could write, because {}, is refused for that', function (kind: string) {
  const broken = BREAKS[kind];
  assert.ok(broken !== undefined, `no broken session named "${kind}"`);
  const workflow = read('claude-review.yml');
  const [[id, job]] = sessionsOf(workflow) as [[string, Job]];
  broken.change(job, workflow);
  assert.deepEqual(writesOf(workflow), [`${id}: ${broken.said}`]);
});
