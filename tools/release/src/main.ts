// The composition root of the two jobs of `release.yml` that decide and change (journal, §422). `plan` reads and decides
// with a token that writes nothing; `apply` decides again, then changes. Exit codes: 0 done, 1 an environment is not
// what its records say, 2 a refusal by name, 3 an error nobody foresaw.
import { SILENCE } from '@architect-os/contracts';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import { apply, type Log } from './application/apply.js';
import { OPERATIONS, plan, type Request } from './application/plan.js';
import { status } from './application/status.js';
import { ENVIRONMENTS, REASONS } from './domain/channel.js';
import { isTag, LostAnswer, ReleaseRefusal } from './domain/version.js';
import { GithubForge } from './infrastructure/github-forge.js';

/** The files of main that may start these jobs: the workflow itself, the control bands and the thread of an incident. */
const CALLERS = ['release.yml', 'bands.yml', 'oncall.yml'].map(
  (file) => `cdeust/architect-os/.github/workflows/${file}@refs/heads/main`,
);
const sha = () => z.string().regex(/^[0-9a-f]{40}$/);
const hostSchema = () =>
  z.object({
    GITHUB_WORKFLOW_REF: z.enum(CALLERS),
    GITHUB_REPOSITORY_OWNER: z.literal('cdeust'),
    GITHUB_SHA: sha(),
    GITHUB_RUN_ID: z.string().regex(/^\d+$/),
    GITHUB_OUTPUT: z.string().min(1),
    GH_TOKEN: z.string().min(1),
    OPERATION: z.enum(OPERATIONS),
    ENVIRONMENT: z.enum(ENVIRONMENTS),
    SUSPECT: sha().or(z.literal('')),
    FROM: z.string().refine(isTag).or(z.literal('')),
  });
/** What the second job takes from the plan of the first. */
const decidedSchema = () =>
  z.object({
    changes: z.array(z.strictObject({ tag: z.string().refine(isTag), reason: z.enum(REASONS) })).min(1),
    since: z.int().nonnegative(),
    approvals: z.int().nonnegative(),
  });

/** What the two jobs need from their process; every one of them is injected. */
export interface ReleaseHost {
  readonly argv: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly fetch: typeof fetch;
  readonly clock: () => Date;
  readonly pause: () => Promise<void>;
}

// Three times what GitHub gives itself to answer one call before it ends it, 10 seconds: a longer wait is a lost
// connection. source: https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#timeouts
const TIMEOUT_MS = 30_000;
// A rhythm, not a limit: how often the address of the users is read again.
const PAUSE_MS = 3_000;

/** The real process: its streams, `fetch` and the clock. */
export const releaseHost = (proc: Pick<ReleaseHost, 'argv' | 'env' | 'stdout' | 'stderr'>): ReleaseHost => ({
  argv: proc.argv.slice(2),
  env: proc.env,
  stdout: proc.stdout,
  stderr: proc.stderr,
  fetch,
  clock: () => new Date(),
  pause: () => setTimeout(PAUSE_MS),
});

/** The version of the repository this module sits in. */
const baseVersion = (): string =>
  z
    .object({ version: z.string() })
    .parse(JSON.parse(String(readFileSync(new URL('../../../package.json', import.meta.url))))).version;

export async function runRelease(host: ReleaseHost): Promise<number> {
  try {
    return await job(host);
  } catch (error) {
    // The word for which job-retry.yml starts the job again (journal, §445): it goes on from what this attempt did.
    if (error instanceof LostAnswer) host.stdout.write(`${SILENCE}\n`);
    const known = error instanceof ReleaseRefusal;
    // An error nobody foresaw must not expose host paths or an answer in the log of the job.
    host.stderr.write(`architect-os release: ${known ? error.message : 'RELEASE_ERROR'}\n`);
    return known ? 2 : 3;
  }
}

async function job(host: ReleaseHost): Promise<number> {
  const env = hostSchema().safeParse(host.env);
  if (!env.success) throw new ReleaseRefusal('HOST_REFUSED', String(env.error.issues[0]!.path[0]));
  const forge = new GithubForge(host.fetch, env.data.GH_TOKEN, TIMEOUT_MS);
  const log: Log = (event, facts) =>
    host.stdout.write(`${JSON.stringify({ at: host.clock().toISOString(), event, ...facts })}\n`);
  const request: Request = {
    operation: env.data.OPERATION,
    environment: env.data.ENVIRONMENT,
    head: env.data.GITHUB_SHA,
    suspect: env.data.SUSPECT,
    from: env.data.FROM,
    base: baseVersion(),
    owner: env.data.GITHUB_REPOSITORY_OWNER,
    run: env.data.GITHUB_RUN_ID,
  };
  if (host.argv.join(' ') === 'plan') {
    const decided = await plan(forge, request);
    log('release-plan', { operation: request.operation, environment: request.environment, ...decided });
    const end = randomUUID();
    appendFileSync(env.data.GITHUB_OUTPUT, `plan<<${end}\n${JSON.stringify(decided)}\n${end}\n`);
    const sound = await status(forge, log);
    // A deployment is how an unsound environment is put right: only the question is answered by a failure.
    return request.operation === 'status' && !sound ? 1 : 0;
  }
  if (host.argv.join(' ') !== 'apply') throw new ReleaseRefusal('JOB_UNKNOWN');
  await apply({ forge, request, decided: decidedOf(host.env['PLAN']), log, pause: host.pause });
  return 0;
}

/** What the first job decided, as it wrote it. */
function decidedOf(text: string | undefined): z.infer<ReturnType<typeof decidedSchema>> {
  try {
    return decidedSchema().parse(JSON.parse(String(text)));
  } catch {
    throw new ReleaseRefusal('HOST_REFUSED', 'PLAN');
  }
}
