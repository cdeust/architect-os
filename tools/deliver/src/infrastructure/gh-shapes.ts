import { z } from 'zod';
import type { CiJob, PullRequestRefusal } from '../domain/ports.js';

// What the answers of GitHub look like, and what the delivery reads in them (`GhForge`, gh-forge.ts).
// The schemas are built when a call needs them, inside functions: a schema at module level is evaluated once, when the
// file is loaded, and the mutation run would replay the whole suite for each of its mutants.

/** The identifier of a Git object returned by the forge. */
export const objectId = () => z.string().regex(/^[0-9a-f]{40}$/);

/** The identifier of a run, before it enters a path. */
export function idSchema() {
  return z.number().int().positive();
}

export function runsSchema() {
  return z.object({
    workflow_runs: z.array(
      z.object({
        id: idSchema(),
        name: z.string(),
        head_sha: z.string(),
        event: z.string(),
        head_branch: z.string().nullable(),
        status: z.string(),
        run_attempt: idSchema().optional(),
      }),
    ),
  });
}

export function jobSchema() {
  return z.object({
    name: z.string(),
    conclusion: z.string().nullable(),
    runner_name: z.string().nullable(),
    steps: z.array(z.object({ name: z.string().optional(), conclusion: z.string().nullable() })).optional(),
  });
}

type ForgeJob = z.infer<ReturnType<typeof jobSchema>>;
/** A job with its identifier, which is also that of its check run. */
export type JobRow = ForgeJob & { id: number };

/** GitHub may include an automatic setup and completion around the workflow steps. */
export function firstStepFailure(steps: ForgeJob['steps']): string | undefined {
  if (steps === undefined) return undefined;
  const first = steps[0]?.name === 'Set up job' && steps[0].conclusion === 'success' ? 1 : 0;
  const step = steps[first];
  if (step?.conclusion !== 'failure' || !step.name) return undefined;
  const rest = steps.slice(first + 1);
  return rest.every(
    (later, i) =>
      later.conclusion === 'skipped' ||
      (i === rest.length - 1 && later.name === 'Complete job' && later.conclusion === 'success'),
  )
    ? step.name
    : undefined;
}

/** The references of the remote whose name starts with the one asked (`git/matching-refs`). */
export function refsSchema() {
  return z.array(z.object({ ref: z.string(), object: z.object({ sha: z.string() }) }));
}

/** A pull request as the forge gives it: the fields the delivery checks, and no other. */
export function pullSchema() {
  return z.object({
    number: idSchema(),
    html_url: z.string(),
    body: z.string().nullish(),
    state: z.string(),
    draft: z.boolean(),
    head: z.object({
      ref: z.string(),
      sha: z.string(),
      // Null when the repository of the head was deleted.
      repo: z.object({ full_name: z.string() }).nullable(),
    }),
    base: z.object({ ref: z.string() }),
    // The account the forge attributes the pull request to.
    user: z.object({ login: z.string() }),
  });
}

export type Pull = z.infer<ReturnType<typeof pullSchema>>;

export function conclusionOf(value: string | null): CiJob['conclusion'] {
  switch (value) {
    case 'success':
    case 'failure':
    case 'cancelled':
    case 'skipped':
    case null:
      return value;
    default:
      return 'other';
  }
}

/**
 * Why the forge refused a new pull request, from the answer of the client (GitHub, « Create a pull request », 422): the
 * destination already holds every commit of the head, merged or not, or another refusal. Nothing of the answer is kept.
 */
export function refusal(out: string): PullRequestRefusal {
  let json: unknown;
  try {
    json = JSON.parse(out);
  } catch {
    // Not JSON: an answer that names nothing, read as a refusal of the forge.
  }
  const parsed = z.object({ errors: z.array(z.object({ message: z.string() })) }).safeParse(json);
  const merged =
    parsed.success && parsed.data.errors.some(({ message }) => message.startsWith('No commits between '));
  return merged ? 'la destination contient déjà le commit livré' : 'la forge a refusé la pull request';
}
