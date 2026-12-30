// The head repository of a pull request to a repository the operator does not own (docs/design/journal/506.md): the
// `publication` of a delivery target. The delivery then pushes to that fork alone, and opens the pull request on the
// destination. The key may be left out, on its own, so that a description written before it keeps its bytes, its
// SHA-256 and its receipts.
//
// The schemas are built inside functions: see launcher-delivery-target.ts.
import { z } from 'zod';
import { readsChange, type checkSchema } from './step-file.js';

/** The two names a publication shares with the rest of a description. */
interface NameSchemas {
  readonly repository: z.ZodType<string>;
  readonly refName: z.ZodType<string>;
}

/** `publication`, each of its keys judged alone; its relationships are `publicationRelationships`'s. */
export function publicationSchema({ repository, refName }: NameSchemas) {
  return z.strictObject({
    // The fork: its owner is the first half of `owner:branch`, by which the forge names the head.
    repository,
    // The name the checkout gives its remote.
    remote: refName,
    // Author and committer of the published commit: the operator, never the host of the internal commits.
    author: z.strictObject({
      // Git ends a name at `<` and a header at a line break: neither may enter it.
      name: z
        .string()
        .regex(/^(?=.*\S)[^\p{Cc}<>]+$/u, 'a name is not empty and holds no control character, < nor >'),
      email: z.string().regex(/^[^\s\p{Cc}<>@]+@[^\s\p{Cc}<>@]+$/u, 'an address is <name>@<domain>'),
    }),
    // What is published: the change of the step without its documents.
    content: z.literal('change'),
  });
}

export type DeclaredPublication = z.output<ReturnType<typeof publicationSchema>>;
export type CheckDeclaration = z.output<ReturnType<typeof checkSchema>>;

/** A publication as a reader of a target finds it: with the checks replayed on the published tree. */
export type TargetPublication = DeclaredPublication & { readonly checks: readonly CheckDeclaration[] };

/** What the relationships of a publication read of the description. */
interface PublishedTarget {
  readonly repository: string;
  readonly remote: string;
  readonly requires: {
    readonly step: { readonly outcome: string };
    readonly gate: unknown;
    readonly ci: unknown;
    readonly identity: unknown;
  };
  readonly publication?: DeclaredPublication | undefined;
}

/** The owner of a repository, as the forge compares it: whatever its case. */
const ownerOf = (repository: string): string => repository.split('/')[0]!.toLowerCase();

/** The faults of a publication beside the rest of the description: the path of each and its message. */
function faults(
  target: PublishedTarget,
  { repository, remote }: DeclaredPublication,
  checks: readonly CheckDeclaration[] | undefined,
): (readonly [boolean, readonly string[], string])[] {
  const { step, gate, ci, identity } = target.requires;
  return [
    [
      ownerOf(repository) === ownerOf(target.repository),
      ['publication', 'repository'],
      'the head repository has another owner than the destination',
    ],
    [
      remote === target.remote,
      ['publication', 'remote'],
      'the remote of the head repository is not the one of the destination',
    ],
    [step.outcome !== 'passed', ['requires', 'step', 'outcome'], 'a publication requires a step that passed'],
    [
      checks === undefined,
      ['requires', 'step', 'checks'],
      'a publication replays each required check: every one is declared by its command',
    ],
    [
      checks?.some(({ command }) => readsChange(command)) === true,
      ['requires', 'step', 'checks'],
      'a program of the launcher judges the change of a step, never a published commit',
    ],
    [gate !== 'none', ['requires', 'gate'], 'no gate judges the published commit of a fork'],
    [ci !== 'none', ['requires', 'ci'], 'no trial branch is pushed to a fork'],
    [
      identity !== 'operator',
      ['requires', 'identity'],
      'a publication acts under the identity of the operator',
    ],
  ];
}

/**
 * The relationships of a publication with the rest of its description, and the checks the delivery replays on the
 * published tree, added to it. `checks`: the declarations of the required checks, undefined when one has none.
 * A description without a publication is given back as it is.
 */
export function withPublication<Target extends PublishedTarget>(
  checks: readonly CheckDeclaration[] | undefined,
) {
  type Read = Omit<Target, 'publication'> & { publication?: TargetPublication };
  return z.custom<Target>().transform((target, context): Read => {
    const { publication, ...rest } = target;
    if (publication === undefined) return rest;
    for (const [broken, path, message] of faults(target, publication, checks))
      if (broken) context.addIssue({ code: 'custom', path: [...path], message });
    // Without them, a fault refused the description above.
    return { ...rest, publication: { ...publication, checks: checks! } };
  });
}
