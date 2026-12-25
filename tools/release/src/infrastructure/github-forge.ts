// The real `Forge` adapter (journal, §422): the releases, the deployments and the environments of this repository, with
// the token of the job. An answer it cannot read whole is a refusal by name, never a shorter list: a record that is
// missed would send users to the wrong version.
import { saysNothing } from '@architect-os/sandbox/github-answer';
import { z } from 'zod';
import { REASONS, type Change, type Environment } from '../domain/channel.js';
import type { Forge } from '../domain/ports.js';
import { isTag, LostAnswer, ReleaseRefusal, type Version } from '../domain/version.js';

const REPOSITORY = 'cdeust/architect-os';
const API = `https://api.github.com/repos/${REPOSITORY}`;
const PAGES = `https://github.com/${REPOSITORY}/releases`;
/** The file of the gate that judges a commit of main. */
const GATE = 'gate-push.yml';
/** The task of a record. The deployments GitHub makes for a job with an environment have the task `deploy`. */
const TASK = 'release';
/** source: docs.github.com/en/rest: 100 entries a page at most. */
const PAGE = 100;

const tag = () => z.string().refine(isTag);
const release = () =>
  z.object({
    id: z.int().positive(),
    tag_name: z.string(),
    target_commitish: z.string(),
    draft: z.boolean(),
    immutable: z.boolean(),
    assets: z.array(z.object({ name: z.string() })),
  });
const deployment = () => z.object({ payload: z.object({ tag: tag(), reason: z.enum(REASONS) }) });
/** The one rule of an environment that asks a person; any other asks nobody. A team has no login. */
const rule = () =>
  z.union([
    z
      .object({
        type: z.literal('required_reviewers'),
        reviewers: z.array(z.object({ reviewer: z.object({ login: z.string().optional() }) })),
      })
      .transform(({ reviewers }) => reviewers.flatMap(({ reviewer }) => reviewer.login ?? [])),
    z.object({ type: z.string() }).transform((): string[] => []),
  ]);
const environment = () => z.object({ protection_rules: z.array(rule()) });
const approval = () =>
  z.object({
    state: z.string(),
    environments: z.array(z.object({ name: z.string() })),
    user: z.object({ login: z.string() }),
  });

type Method = 'GET' | 'POST' | 'PATCH';

export class GithubForge implements Forge {
  constructor(
    private readonly fetchFn: typeof fetch,
    private readonly token: string,
    private readonly timeoutMs: number,
  ) {}

  async versions(): Promise<readonly Version[]> {
    const releases = await this.all('/releases', release());
    return releases
      .filter((held) => !held.draft && isTag(held.tag_name))
      .map((held) => ({
        release: held.id,
        tag: held.tag_name,
        commit: held.target_commitish,
        immutable: held.immutable,
        files: held.assets.map(({ name }) => name),
      }));
  }

  async records(name: Environment): Promise<readonly Change[]> {
    const held = await this.all(`/deployments?environment=${name}&task=${TASK}`, deployment());
    return held.map(({ payload }) => payload).reverse();
  }

  async latest(): Promise<string | null> {
    return (await this.read('/releases/latest', z.object({ tag_name: z.string() }), 404))?.tag_name ?? null;
  }

  async latestForUsers(): Promise<string | null> {
    // GitHub answers this address with the page of the release it recommends, or with the list when there is none.
    const answer = await this.send(`${PAGES}/latest`, { method: 'HEAD', redirect: 'manual' });
    const page = answer.headers.get('location');
    return page?.startsWith(`${PAGES}/tag/`) ? page.slice(`${PAGES}/tag/`.length) : null;
  }

  async gatePassed(commit: string): Promise<boolean> {
    const path = `/actions/workflows/${GATE}/runs?branch=main&status=success&head_sha=${commit}`;
    return (await this.read(path, z.object({ total_count: z.int() })))!.total_count > 0;
  }

  async holds(version: string, sought: string): Promise<boolean> {
    const path = `/compare/${sought}...${version}?per_page=1`;
    const { status } = (await this.read(path, z.object({ status: z.string() })))!;
    return status === 'ahead' || status === 'identical';
  }

  async approvers(): Promise<readonly string[]> {
    const held = await this.read('/environments/production', environment(), 404);
    return held?.protection_rules.flat() ?? [];
  }

  async approvedBy(run: string): Promise<readonly string[]> {
    const held = (await this.read(`/actions/runs/${run}/approvals`, z.array(approval())))!;
    return held
      .filter(({ state, environments }) => state === 'approved' && environments.some(isProduction))
      .map(({ user }) => user.login);
  }

  async recommend({ release: id }: Version): Promise<void> {
    await this.call('PATCH', `/releases/${id}`, { prerelease: false, make_latest: 'true' });
  }

  async withdraw({ release: id }: Version): Promise<void> {
    await this.call('PATCH', `/releases/${id}`, { prerelease: true, make_latest: 'false' });
  }

  async record(name: Environment, version: Version, { tag, reason }: Change, run: string): Promise<void> {
    const made = await this.call('POST', '/deployments', {
      ref: version.commit,
      task: TASK,
      environment: name,
      payload: { tag, reason },
      description: `${reason} ${tag}`,
      auto_merge: false,
      // The gate judged the commit before the version was built.
      required_contexts: [],
      production_environment: name === 'production',
    });
    const { id } = parsed(z.object({ id: z.int().positive() }), await body(made));
    await this.call('POST', `/deployments/${id}/statuses`, {
      state: 'success',
      environment_url: `${PAGES}/tag/${tag}`,
      log_url: `https://github.com/${REPOSITORY}/actions/runs/${run}`,
    });
  }

  /** Every page of a list, up to the first that is not full. */
  private async all<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
    const entries: T[] = [];
    const query = path.includes('?') ? '&' : '?';
    for (let page = 1; entries.length === (page - 1) * PAGE; page++)
      entries.push(...(await this.read(`${path}${query}per_page=${PAGE}&page=${page}`, z.array(schema)))!);
    return entries;
  }

  /** The answer, typed; null when its status is the one given for "there is none". */
  private async read<T>(path: string, schema: z.ZodType<T>, none?: number): Promise<T | null> {
    const answer = await this.call('GET', path, undefined, none);
    return answer.status === none ? null : parsed(schema, await body(answer));
  }

  private async call(method: Method, path: string, sent?: unknown, none?: number): Promise<Response> {
    const answer = await this.send(API + path, {
      method,
      redirect: 'error',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${this.token}`,
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify(sent),
    });
    if (answer.ok || answer.status === none) return answer;
    const Stopped = (await saysNothing(answer)) ? LostAnswer : ReleaseRefusal;
    throw new Stopped('FORGE_REFUSED', `status ${answer.status}`);
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch {
      throw new LostAnswer('FORGE_UNREACHABLE');
    }
  }
}

const isProduction = ({ name }: { name: string }): boolean => name === 'production';

async function body(answer: Response): Promise<unknown> {
  try {
    return await answer.json();
  } catch {
    throw new LostAnswer('FORGE_UNREAD', 'not JSON');
  }
}

function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const read = schema.safeParse(value);
  if (!read.success) throw new ReleaseRefusal('FORGE_UNREAD', 'unexpected shape');
  return read.data;
}
