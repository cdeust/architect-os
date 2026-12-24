import assert from 'node:assert/strict';
import { reviewedHead, stepVerdicts } from '../../tools/workflow-programs/src/domain/review.js';

/**
 * What a review run is for the merge chain, held equal to what scripts/ci_review_runs.py says of it. The two functions
 * of the resolver are called, never read as text: on the copy the mutation tool makes, the text of a source is another
 * text (cucumber.mjs, the profile `mutation`), and a changed line of theirs must fail here.
 */
export interface ReviewResolver {
  /** The head commit a run reviewed, or undefined for a run that is not one of the review. */
  head(run: Run): string | undefined;
  /** The verdicts a job of that run gave. */
  verdicts(job: VerdictJob): readonly string[];
}
interface Run {
  path: string;
  event: string;
  head_branch: string;
  display_title: string;
}
interface VerdictJob {
  name: string | undefined;
  steps: { name: string; conclusion: string }[];
}
/** The table of the reader, and the jobs of claude-review.yml: the names a resolver may meet. */
interface Table {
  main: string;
  event: string;
  verdictJob: string;
  verdictSteps: Record<string, string>;
}
interface ReviewJob {
  name?: string;
  steps?: { name?: string }[];
}

export const RESOLVER: ReviewResolver = { head: reviewedHead, verdicts: stepVerdicts };

const PATH = '.github/workflows/claude-review.yml';
const HEAD = 'a'.repeat(40);
/**
 * Titles that name a head: a branch name holds no U+0020, and may hold what Unicode calls a space, of which the `\s` of
 * Python and that of TypeScript make two lists (U+0085 is in the first alone, U+FEFF in the second alone).
 */
const NAMING: readonly string[] = [
  `PR Review feature ${HEAD}`,
  `PR Review a/b-c.d ${HEAD}`,
  `PR Review a\u0085b ${HEAD}`,
  `PR Review a\u00a0b ${HEAD}`,
  `PR Review a\ufeffb ${HEAD}`,
  `PR Review a\u2028b ${HEAD}`,
];
/** And titles that nearly do. */
export const TITLES: readonly string[] = [
  ...NAMING,
  `PR Review ${HEAD}`,
  `PR Review two words ${HEAD}`,
  `PR Review  ${HEAD}`,
  `PR Review feature ${HEAD} x`,
  `PR Review feature ${HEAD}\n`,
  `PR Review feature ${HEAD}a`,
  `PR Review feature ${HEAD.slice(1)}`,
  `PR Review feature ${HEAD.toUpperCase()}`,
  `x PR Review feature ${HEAD}`,
  `Review feature ${HEAD}`,
  `Claude security review feature ${HEAD}`,
];

export function assertResolverOfTheReader(
  resolver: ReviewResolver,
  table: Table,
  heads: readonly (string | null)[],
  jobs: readonly ReviewJob[],
): void {
  const run: Run = {
    path: PATH,
    event: table.event,
    head_branch: table.main,
    display_title: TITLES[0] as string,
  };
  assert.deepEqual(
    TITLES.filter((_, rank) => heads[rank] === HEAD),
    NAMING,
    'the reader does not name the head in the titles that hold one, and in these alone',
  );
  assert.deepEqual(
    TITLES.map((title) => resolver.head({ ...run, display_title: title }) ?? null),
    heads,
    'the resolver and the reader do not name the same head in the same title',
  );
  const others: Partial<Run>[] = [
    { path: '.github/workflows/claude-security-review.yml' },
    { event: 'pull_request' },
    { head_branch: 'feature' },
  ];
  for (const other of others) {
    assert.equal(
      resolver.head({ ...run, ...other }),
      undefined,
      `a run of the review for the resolver alone: ${JSON.stringify(other)}`,
    );
  }

  const names = jobs.flatMap(({ steps }) => (steps ?? []).flatMap(({ name }) => name ?? []));
  for (const step of Object.keys(table.verdictSteps)) assert.ok(names.includes(step), `no step ${step}`);
  for (const step of names) {
    const steps = [{ name: step, conclusion: 'success' }];
    const verdict = table.verdictSteps[step];
    for (const { name } of jobs) {
      assert.deepEqual(
        resolver.verdicts({ name, steps }),
        name === table.verdictJob && verdict !== undefined ? [verdict] : [],
        `the resolver does not read the step ${step} of the job ${name} as the reader does`,
      );
    }
  }
}

const retitled = (title: (from: string) => string): ReviewResolver => ({
  ...RESOLVER,
  head: (run) => RESOLVER.head({ ...run, display_title: title(run.display_title) }),
});
const blind = (known: Partial<Run>): ReviewResolver => ({
  ...RESOLVER,
  head: (run) => RESOLVER.head({ ...run, ...known }),
});
const renamed = (steps: Record<string, string>): ReviewResolver => ({
  ...RESOLVER,
  verdicts: (job) =>
    RESOLVER.verdicts({
      ...job,
      steps: job.steps.map((step) => ({ ...step, name: steps[step.name] ?? step.name })),
    }),
});

/** Resolvers that read a review run by other words than the reader. */
export const RESOLVER_BREAKS: Record<string, ReviewResolver> = {
  'that reads another title': retitled((title) =>
    title.startsWith('PR ') ? title.slice('PR '.length) : `PR ${title}`,
  ),
  'that reads a part of the title': retitled((title) => /PR Review .*/.exec(title)?.[0] ?? title),
  'that reads a run of another file': blind({ path: PATH }),
  'that reads a run another event started': blind({ event: 'workflow_run' }),
  'that reads a run on another branch': blind({ head_branch: 'main' }),
  'that reads the verdict in another job': {
    ...RESOLVER,
    verdicts: (job) =>
      RESOLVER.verdicts({ ...job, name: job.name === 'Claude review' ? 'Claude review verdict' : 'other' }),
  },
  'that reads a third step as an approval': renamed({ 'PR Review': 'Verdict approve' }),
  'that reads a block as an approval': renamed({ 'Verdict block': 'Verdict approve' }),
};
