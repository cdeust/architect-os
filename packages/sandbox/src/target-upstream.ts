// What a target worked by the loop of another repository declares (docs/design/journal/510.md), beside what a delivery
// requires: `upstream`, the repository its changes are meant for when the target is a fork of it, and `prepare`, what
// installs the project before its checks. Each key may be left out, on its own: absent, it stays absent from the parsed
// target, so that a description written before it keeps its bytes, its SHA-256 and its receipts.
//
// The schemas are built inside functions: see launcher-delivery-target.ts.
import { z } from 'zod';
import { readsChange, type checkSchema } from './step-file.js';

/** The two names an upstream shares with the rest of a description. */
interface NameSchemas {
  readonly repository: z.ZodType<string>;
  readonly refName: z.ZodType<string>;
}

/** `upstream`: the maintainer's repository, the branch a change is asked on, and who signs the published commit. */
export function upstreamSchema({ repository, refName }: NameSchemas) {
  return z.strictObject({
    repository,
    branch: refName,
    author: z.strictObject({
      // Git ends a name at `<` and a header at a line break: neither may enter it.
      name: z
        .string()
        .regex(/^(?=.*\S)[^\p{Cc}<>]+$/u, 'a name is not empty and holds no control character, < nor >'),
      email: z.string().regex(/^[^\s\p{Cc}<>@]+@[^\s\p{Cc}<>@]+$/u, 'an address is <name>@<domain>'),
    }),
  });
}

/**
 * `prepare`: the commands that install the project, played in the checkout of the target by a job that holds no secret,
 * and the one folder they fill. That folder is carried to the jobs that play the checks and put back at the same absolute
 * path, since an installed environment holds its own path: a check names the programs in it by that path, written out.
 * Its last name is reserved: what fills it is code of the target, and it is put back in a job that holds a secret, so it
 * is never a folder where a program of the machine looks for another one (`~/.local`, for example).
 */
export function prepareSchema() {
  const word = z
    .string()
    .regex(/^\P{Cc}+$/u, 'a word of the command is not empty and holds no control character');
  return z.strictObject({
    environment: z
      .string()
      .regex(
        /^(?:\/[A-Za-z0-9._-]+)+\/aos-environment$/,
        'the environment is an absolute path that ends by /aos-environment',
      )
      .refine(
        (path) => path.split('/').every((name) => name !== '.' && name !== '..'),
        'a name of the environment is neither . nor ..',
      ),
    commands: z.array(z.array(word).min(1)).min(1),
  });
}

export type CheckDeclaration = z.output<ReturnType<typeof checkSchema>>;

/** What the relationships of an upstream read of the description. */
interface UpstreamTarget {
  readonly repository: string;
  readonly requires: { readonly step: { readonly outcome: string } };
  readonly upstream?: z.output<ReturnType<typeof upstreamSchema>> | undefined;
}

const ownerOf = (repository: string): string => repository.split('/')[0]!;

/** Whether two repositories have one owner, as the forge compares it: whatever the case. */
const sameOwner = (one: string, other: string): boolean =>
  ownerOf(one).localeCompare(ownerOf(other), 'en', { sensitivity: 'accent' }) === 0;

/**
 * The relationships of an upstream with the rest of its description: the change is published on another tree than the one
 * the step judged, so each required check must be one that can be replayed there. `checks`: the declarations of the
 * required checks, undefined when there is none or when one is named alone.
 */
export function upstreamRelationships<Target extends UpstreamTarget>(
  checks: readonly CheckDeclaration[] | undefined,
) {
  const holds = (judged: (upstream: NonNullable<Target['upstream']>, target: Target) => boolean) => {
    return (target: Target) => target.upstream === undefined || judged(target.upstream, target);
  };
  return z
    .custom<Target>()
    .refine(
      holds((upstream, target) => !sameOwner(upstream.repository, target.repository)),
      { path: ['upstream', 'repository'], message: 'the upstream has another owner than the target' },
    )
    .refine(
      holds((_upstream, target) => target.requires.step.outcome === 'passed'),
      { path: ['requires', 'step', 'outcome'], message: 'an upstream requires a step that passed' },
    )
    .refine(
      holds(() => checks !== undefined),
      {
        path: ['requires', 'step', 'checks'],
        message: 'an upstream replays each required check: every one is declared by its command',
      },
    )
    .refine(
      holds(() => checks?.some(({ command }) => readsChange(command)) !== true),
      {
        path: ['requires', 'step', 'checks'],
        message: 'a program of the launcher judges the change of a step, never a published commit',
      },
    );
}
