// What a run does, decided before anything is built, tried or changed (journal, §422).
import { standing, upTo, type Change, type Environment } from '../domain/channel.js';
import type { Forge } from '../domain/ports.js';
import { installable, known, nextTag, ReleaseRefusal, type Version } from '../domain/version.js';

export const OPERATIONS = ['status', 'deploy', 'rollback', 'rehearse'] as const;
export type Operation = (typeof OPERATIONS)[number];

export interface Request {
  readonly operation: Operation;
  readonly environment: Environment;
  /** The commit of main the run was started from: the one a new version is built from. */
  readonly head: string;
  /** When it names a commit, the environment goes back only if that takes the commit away (`removes`). */
  readonly suspect: string;
  /** When it names a version, a return is decided about that one: refused once the environment runs another. */
  readonly from: string;
  /** The version of `package.json`. */
  readonly base: string;
  /** The account that authorises production. */
  readonly owner: string;
  readonly run: string;
}

export interface Plan {
  /** The tag to publish the head under, or null when every version of the plan exists. */
  readonly build: string | null;
  /** The versions installed on clean machines first: the changes wait for them. */
  readonly tries: readonly string[];
  /** Whether the changes wait for the owner. */
  readonly authorise: boolean;
  /** In their order. */
  readonly changes: readonly Change[];
  /** The versions installed on clean machines afterwards: a return waits for no machine. */
  readonly checks: readonly string[];
  /** How many changes the environment had on record: what the owner authorises, they authorise from there. */
  readonly since: number;
  /** How many times the owner had approved this run: GitHub keeps the approvals of its earlier attempts. */
  readonly approvals: number;
}
type Decided = Omit<Plan, 'since' | 'approvals'>;

const NOTHING: Decided = { build: null, tries: [], authorise: false, changes: [], checks: [] };

/** The versions an environment can go back to, the live one last. Users follow the mark of GitHub, so it decides. */
export async function liveIn(forge: Forge, environment: Environment): Promise<string[]> {
  const stack = standing(await forge.records(environment));
  if (environment === 'staging') return stack;
  const latest = await forge.latest();
  return latest === null ? [] : upTo(stack, latest);
}

const approvalsOf = async (forge: Forge, { run, owner }: Request): Promise<number> =>
  (await forge.approvedBy(run)).filter((login) => login === owner).length;

export async function plan(forge: Forge, request: Request): Promise<Plan> {
  const since = (await forge.records(request.environment)).length;
  const decided = await decide(forge, request);
  const approvals = decided.authorise ? await approvalsOf(forge, request) : 0;
  return { ...decided, since, approvals };
}

async function decide(forge: Forge, request: Request): Promise<Decided> {
  const { operation, environment } = request;
  const versions = await forge.versions();
  const stack = await liveIn(forge, environment);
  switch (operation) {
    case 'status':
      return { ...NOTHING, checks: stack.slice(-1) };
    case 'deploy':
      return environment === 'staging'
        ? toStaging(forge, request, versions, stack)
        : toProduction(forge, request, versions, stack);
    case 'rollback':
      return back(forge, request, versions, stack);
    case 'rehearse':
      return rehearsal(environment, versions, stack);
  }
}

const deployed = (tag: string): Pick<Decided, 'tries' | 'changes'> => ({
  tries: [tag],
  changes: [{ tag, reason: 'deploy' }],
});

/** The head of main, once the gate let it through: the version already built from it, or a new one. */
async function toStaging(
  forge: Forge,
  { head, base }: Request,
  versions: readonly Version[],
  stack: readonly string[],
): Promise<Decided> {
  const built = versions.find(({ commit }) => commit === head)?.tag;
  if (built === undefined) {
    if (!(await forge.gatePassed(head))) throw new ReleaseRefusal('GATE_NOT_PASSED', head);
    const tag = nextTag(base, versions);
    return { ...NOTHING, build: tag, ...deployed(tag) };
  }
  if (built === stack.at(-1)) return NOTHING;
  installable(versions, built);
  return { ...NOTHING, ...deployed(built) };
}

/** Production takes the version staging runs: never another one, never a new build. */
async function toProduction(
  forge: Forge,
  { owner }: Request,
  versions: readonly Version[],
  stack: readonly string[],
): Promise<Decided> {
  // A job that names an environment GitHub does not know creates it, open to all: this comes first.
  if (!(await forge.approvers()).includes(owner)) throw new ReleaseRefusal('PRODUCTION_NOT_PROTECTED');
  const tag = (await liveIn(forge, 'staging')).at(-1);
  if (tag === undefined) throw new ReleaseRefusal('NOTHING_IN_STAGING');
  if (tag === stack.at(-1)) return NOTHING;
  installable(versions, tag);
  return { ...NOTHING, ...deployed(tag), authorise: true };
}

/** The version before the live one. It was tried before it was live and its files cannot change: nothing is awaited. */
async function back(
  forge: Forge,
  { environment, suspect, from }: Request,
  versions: readonly Version[],
  stack: readonly string[],
): Promise<Decided> {
  const [previous, current] = pair(environment, stack);
  if (from !== '' && from !== current) throw new ReleaseRefusal('LIVE_CHANGED', current);
  installable(versions, previous);
  if (suspect !== '' && !(await removes(forge, suspect, known(versions, current), known(versions, previous))))
    return NOTHING;
  return { ...NOTHING, changes: [{ tag: previous, reason: 'rollback' }], checks: [previous] };
}

/**
 * Whether going back takes a commit away from users. Every version passed the gate before it was built, so one that
 * holds the commit and still passes was judged with it, or with its repair.
 */
const removes = async (forge: Forge, suspect: string, live: Version, before: Version): Promise<boolean> =>
  (await forge.holds(live.commit, suspect)) &&
  !(await forge.holds(before.commit, suspect)) &&
  !(await forge.gatePassed(live.commit));

/** The same return, in staging, then the way forward again. */
function rehearsal(
  environment: Environment,
  versions: readonly Version[],
  stack: readonly string[],
): Decided {
  if (environment === 'production') throw new ReleaseRefusal('REHEARSAL_IN_PRODUCTION');
  const [previous, current] = pair(environment, stack);
  for (const tag of [previous, current]) installable(versions, tag);
  return {
    ...NOTHING,
    changes: [
      { tag: previous, reason: 'rollback' },
      { tag: current, reason: 'return' },
    ],
    checks: [previous, current],
  };
}

function pair(environment: Environment, stack: readonly string[]): [previous: string, current: string] {
  const [previous, current] = stack.slice(-2);
  if (current === undefined) throw new ReleaseRefusal('NO_PREVIOUS_VERSION', environment);
  return [previous!, current];
}
